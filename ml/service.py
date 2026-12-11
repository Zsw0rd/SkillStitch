"""Offline retrieval service. Next.js is the authenticated, public-facing boundary."""
from __future__ import annotations

import json
import hashlib
import os
import secrets
import threading
from collections import OrderedDict
from contextlib import asynccontextmanager
from pathlib import Path
from urllib.parse import urlsplit
from typing import Literal

ROOT = Path(__file__).resolve().parent
os.environ.setdefault("HF_HOME", str(ROOT / ".cache/huggingface"))
os.environ.setdefault("HF_HUB_OFFLINE", "1")
os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")

import numpy as np
from fastapi import Depends, FastAPI, Header, HTTPException, UploadFile, File, Request
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
from ml.guest import guests
from ml.resume import parse_resume, MAX_BYTES
from ml.retrieval import passages
from ml.career_catalogue import CATALOGUE, DIRECTORY, TOPICS, content_fingerprints, load_learning_content, topic_for_skill
from ml.telemetry import begin_request, finish_request, safe_operation, begin_initialization, finish_initialization
from ml.assessment_selection import RESOURCE_ASSESSMENT_UNAVAILABLE, question_in_skill_scope, resource_question_indices
from ml.resource_scopes import guide_for_resource, guide_only_question_ids
from ml.sql_practical import QUERY_LIMIT, QueryError, evaluate_query
from ml.focused_practice import authored_focused_questions

_QUESTION_MAP = None


LABEL_MIN_CONFIDENCE = 0.8


def _read_map_rows(path: Path) -> dict:
    try:
        rows = json.loads(path.read_text(encoding="utf8")).get("rows", {})
    except (OSError, ValueError, AttributeError):
        return {}
    return rows if isinstance(rows, dict) else {}


def _load_question_map(root: Path = ROOT, env=None) -> dict:
    """question id -> {subskill_id, objective_id} for evidence attribution (DECISIONS D18, D20).

    The automatic embedding map (question-map.json) failed its sign-off review (58% wrong in a
    260-row sample; docs/learning-engine-v2/SIGNOFF.md), so it is never served by default.
    Served rows come from two sources:
    1. question-map-reviewed.json: the 260 reviewed rows with corrections applied. These take
       precedence, and a null objective there means "no fit" and blocks any other label.
    2. question-map-labelled.json: independent model labels of the rest of the bank, served only
       at confidence >= LABEL_MIN_CONFIDENCE (99% agreement with the reviewed rows in the pilot).
    Every other bank question is skill-level evidence only. ML_QUESTION_MAP_UNREVIEWED=1 restores
    the raw embedding map for offline evaluation; never enable it for learners.
    """
    env = os.environ if env is None else env
    folder = root / "data/taxonomy"
    if env.get("ML_QUESTION_MAP_UNREVIEWED") == "1":
        return {qid: {"subskill_id": row.get("subskill_id"), "objective_id": row.get("objective_id")}
                for qid, row in _read_map_rows(folder / "question-map.json").items()
                if isinstance(row, dict) and row.get("objective_id")}
    reviewed = {qid: row for qid, row in _read_map_rows(folder / "question-map-reviewed.json").items() if isinstance(row, dict)}
    served = {}
    for qid, row in _read_map_rows(folder / "question-map-labelled.json").items():
        if qid in reviewed or not isinstance(row, dict) or not row.get("objective_id"):
            continue
        try:
            confident = float(row.get("confidence", 0)) >= LABEL_MIN_CONFIDENCE
        except (TypeError, ValueError):
            confident = False
        if confident:
            served[qid] = {"subskill_id": row.get("subskill_id"), "objective_id": row["objective_id"]}
    for qid, row in reviewed.items():
        if row.get("objective_id"):
            served[qid] = {"subskill_id": row.get("subskill_id"), "objective_id": row["objective_id"]}
    return served


def _question_map() -> dict:
    """Loaded once; absence tolerated."""
    global _QUESTION_MAP
    if _QUESTION_MAP is None:
        _QUESTION_MAP = _load_question_map()
    return _QUESTION_MAP


class Skill(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str = Field(min_length=1, max_length=100)
    name: str = Field(min_length=1, max_length=160)
    score: float | None = Field(default=None, ge=0, le=100)
    target: float = Field(default=75, ge=0, le=100)
    importance: float = Field(default=1, ge=0, le=10)


class RecommendationRequest(BaseModel):
    skills: list[Skill] = Field(min_length=1, max_length=40)
    role: str = Field(default="Learner", max_length=200)
    limit: int = Field(default=4, ge=1, le=5)


SLOT_KINDS = ("weakness", "misunderstood", "retention", "challenge")
SPILL_ORDER = ("weakness", "challenge", "retention", "misunderstood")


class DailySlot(BaseModel):
    """One daily-blueprint slot (LE-B6). Objective ids are taxonomy objectives."""
    model_config = ConfigDict(extra="forbid")
    kind: Literal["weakness", "misunderstood", "retention", "challenge"]
    count: int = Field(ge=0, le=20)
    skill_ids: list[str] = Field(default_factory=list, max_length=40)
    objective_ids: list[str] = Field(default_factory=list, max_length=200)
    difficulty_delta: int = Field(default=0, ge=-1, le=1)

    @field_validator("skill_ids", "objective_ids")
    @classmethod
    def _bounded(cls, values):
        if any(len(value) > 160 for value in values):
            raise ValueError("identifier too long")
        return values


class AssessmentRequest(RecommendationRequest):
    count: int = Field(default=10, ge=1, le=20)
    difficulty: int = Field(default=1, ge=1, le=5)
    context: str = Field(default="", max_length=2000)
    purpose: Literal["skill", "course"] = "skill"
    resource_url: str = Field(default="", max_length=2000)
    focused: bool = False
    recent_question_ids: list[str] = Field(default_factory=list, max_length=2000)
    seen_question_ids: list[str] = Field(default_factory=list, max_length=5000)
    seen_family_ids: list[str] = Field(default_factory=list, max_length=5000)
    per_skill_difficulty: dict[str, int] = Field(default_factory=dict, max_length=40)
    allow_revision: bool = False
    slots: list[DailySlot] | None = Field(default=None, max_length=4)

    @model_validator(mode="after")
    def _slots_fit(self):
        if self.slots and sum(slot.count for slot in self.slots) > self.count:
            raise ValueError("slot counts exceed count")
        return self

    @field_validator("recent_question_ids", "seen_question_ids", "seen_family_ids")
    @classmethod
    def _bounded_ids(cls, values):
        if any(len(value) > 100 for value in values):
            raise ValueError("identifier too long")
        return values

    @field_validator("per_skill_difficulty")
    @classmethod
    def _bounded_levels(cls, values):
        if any(not 1 <= level <= 5 for level in values.values()):
            raise ValueError("difficulty must be 1..5")
        return values


class AssessmentPoolRequest(BaseModel):
    """One-skill candidate pool for a server-side adaptive session (DECISIONS D7).

    Keys are returned because Next.js stores the pool server-side only
    (assessment_sessions, service role) and grades each step itself.
    """
    model_config = ConfigDict(extra="forbid")
    skill: Skill
    role: str = Field(default="Learner", max_length=200)
    recent_question_ids: list[str] = Field(default_factory=list, max_length=2000)
    seen_question_ids: list[str] = Field(default_factory=list, max_length=5000)
    seen_family_ids: list[str] = Field(default_factory=list, max_length=5000)
    limit: int = Field(default=48, ge=1, le=60)
    # Entitlement cap chosen by Next.js (free skill checks stay at levels 1-2).
    max_level: int = Field(default=5, ge=1, le=5)

    @field_validator("recent_question_ids", "seen_question_ids", "seen_family_ids")
    @classmethod
    def _bounded_ids(cls, values):
        if any(len(value) > 100 for value in values):
            raise ValueError("identifier too long")
        return values


def _pool_question(question: dict, skill: Skill) -> dict:
    """Serving shape identical to assessment(): keys plus V2 metadata (D11, D14)."""
    q = dict(question)
    q["skill_id"] = skill.id
    q["skill_name"] = skill.name
    q["family_id"] = q.get("family_id") or q["id"]
    q["version"] = q.get("version", 1)
    q["option_count"] = len(q["options"])
    q["authoring_objective_id"] = q.pop("objective_id", None)
    q["objective_id"] = q.get("taxonomy_objective_id") or _question_map().get(q["id"], {}).get("objective_id")
    q["subskill_id"] = q.get("subskill_id") or _question_map().get(q["id"], {}).get("subskill_id")
    return q


class AnalysisRequest(RecommendationRequest):
    average_test_score: float = Field(default=0, ge=0, le=100)
    test_count: int = Field(default=0, ge=0)


def load_question_exclusions(questions, registry_path=None) -> frozenset[str]:
    """Selection policy only: keep original bank/vector rows and sealed keys intact."""
    try:
        registry = json.loads((registry_path or ROOT / "data/question-quality.json").read_text(encoding="utf8"))
        if not isinstance(registry, dict) or set(registry) != {"version", "scope", "excluded"}:
            raise ValueError()
        if registry["version"] != "2026.11-question-quality-1" or not isinstance(registry["scope"], str) or not registry["scope"].strip():
            raise ValueError()
        if not isinstance(registry["excluded"], list) or not registry["excluded"]:
            raise ValueError()
        additions = [] if registry_path else json.loads((ROOT / "data/lessons/question-exclusions.json").read_text(encoding="utf8"))
        if not isinstance(additions, list):
            raise ValueError()
        known = {question["id"]: question for question in questions}
        if len(known) != len(questions):
            raise ValueError()
        excluded = set()
        for index, row in enumerate([*registry["excluded"], *additions]):
            fields = {"id", "prompt", "reason_code", "reason", "reference_urls"}
            newly_reviewed = index >= len(registry["excluded"])
            if newly_reviewed:
                fields.add("keyed_answer")
            if not isinstance(row, dict) or set(row) != fields:
                raise ValueError()
            if any(not isinstance(row[key], str) or not row[key].strip() for key in ["id", "prompt", "reason_code", "reason"]):
                raise ValueError()
            if row["id"] not in known or row["id"] in excluded or row["prompt"] != known[row["id"]]["prompt"]:
                raise ValueError()
            question = known[row["id"]]
            if newly_reviewed and row["keyed_answer"] != question["options"][question["correct_index"]]:
                raise ValueError()
            if not isinstance(row["reference_urls"], list) or not row["reference_urls"]:
                raise ValueError()
            for reference in row["reference_urls"]:
                parsed = urlsplit(reference) if isinstance(reference, str) else None
                if not parsed or parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password:
                    raise ValueError()
            excluded.add(row["id"])
        return frozenset(excluded)
    except (OSError, ValueError, TypeError, KeyError, IndexError):
        raise RuntimeError("Question-quality registry is missing, malformed, stale or references an unknown question.") from None


class LearningEngine:
    def __init__(self):
        self.backend = os.environ.get("ML_BACKEND", "onnx" if os.environ.get("VERCEL") else "torch")
        self.lock = threading.Lock()
        self.cache_lock = threading.Lock()
        self.embedding_cache = OrderedDict()
        self.batch_size = 16
        self.resources, self.questions = load_learning_content()
        self.excluded_question_ids = load_question_exclusions(self.questions)
        self.guide_only_question_ids = guide_only_question_ids(self.resources, self.questions)
        self.public_assessment_contexts = {topic: {r["title"][:500] for r in self.resources if topic in r["topics"]} for topic in TOPICS}
        if self.backend == "onnx":
            from ml.onnx_encoder import OnnxEncoder
            directory = Path(os.environ.get("ML_ARTIFACT_DIR", ROOT / "artifacts/cloud"))
            self.report = json.loads((directory / "metrics.json").read_text(encoding="utf8"))
            self.model = OnnxEncoder(directory)
            self.batch_size = 4
            with np.load(directory / "catalogue.npz", allow_pickle=False) as cached:
                self.resource_vectors = cached["resources"]
                self.question_vectors = cached["questions"]
                self.topic_vectors = cached["topics"]
                self.passage_vectors = cached["passages"]
                self.passage_owners = cached["owners"]
            self._career_vectors()
            if (directory / "public-queries.json").exists():
                keys = json.loads((directory / "public-queries.json").read_text(encoding="utf8"))
                with np.load(directory / "public-queries.npz", allow_pickle=False) as cached:
                    self.embedding_cache.update(zip(keys, cached["vectors"]))
            self._append_generated()
            return
        import torch
        from sentence_transformers import SentenceTransformer
        checkpoint = ROOT / "artifacts/retriever"
        if not (checkpoint / "config.json").exists():
            raise RuntimeError("Trained model missing. Run npm run ml:prepare and npm run ml:train first.")
        self.report = json.loads((ROOT / "artifacts/metrics.json").read_text(encoding="utf-8"))
        torch.set_num_threads(min(4, os.cpu_count() or 1))
        requested = os.environ.get("ML_DEVICE", self.report.get("inference_device", "cpu"))
        device = ("cuda" if torch.cuda.is_available() else "cpu") if requested == "auto" else requested
        self.model = SentenceTransformer(str(checkpoint), device=device, local_files_only=True, trust_remote_code=False)
        self.model.eval()
        self._catalogue_vectors(checkpoint)
        self._append_generated()

    def _append_generated(self):
        # After the career ordering checks; off unless ML_GENERATED_QUESTIONS=1 and the hash verifies.
        from ml.generated_serving import append_to_engine
        append_to_engine(self)

    def _catalogue_vectors(self, checkpoint: Path):
        # Only public catalogue/question embeddings enter this cache. Resume
        # vectors and guest inputs are never persisted here.
        digest = hashlib.sha256()
        inputs = sorted(checkpoint.rglob("*.json")) + sorted(checkpoint.glob("*.safetensors")) + [ROOT / "data/resources.json", ROOT / "data/questions.json", DIRECTORY / "resources.json", DIRECTORY / "questions.json", *sorted((ROOT / "data/lessons").glob("*.json")), DIRECTORY / "catalogue.json", ROOT / "retrieval.py"]
        for filename in inputs:
            with filename.open("rb") as source:
                digest.update(hashlib.file_digest(source, "sha256").digest())
        digest.update(json.dumps(TOPICS, sort_keys=True).encode())
        digest.update(str(self.model.max_seq_length).encode())
        digest.update(str(self.report.get("retrieval", "intro-only")).encode())
        cache_dir = ROOT / "artifacts/catalogue-cache"
        cache_dir.mkdir(exist_ok=True)
        filename = cache_dir / (digest.hexdigest() + ".npz")
        if filename.exists():
            try:
                with np.load(filename, allow_pickle=False) as cached:
                    self.resource_vectors = cached["resources"]
                    self.question_vectors = cached["questions"]
                    self.topic_vectors = cached["topics"]
                    self.passage_vectors = cached["passages"] if self.report.get("retrieval") == "passages-v1" else None
                    self.passage_owners = cached["owners"]
                return
            except (OSError, ValueError, KeyError):
                pass  # Rebuild a partial/corrupted cache using the local model.
        self.resource_vectors = self.encode([r["title"] + ". " + r["description"] for r in self.resources])
        self.passage_vectors = None
        if self.report.get("retrieval") == "passages-v1":
            chunks, owners = [], []
            for index, resource in enumerate(self.resources):
                windows = passages(resource)
                chunks.extend(windows)
                owners.extend([index] * len(windows))
            self.passage_vectors = self.encode(chunks)
            self.passage_owners = np.array(owners)
        self.question_vectors = self.encode([q["prompt"] for q in self.questions])
        self.topic_vectors = self.encode(list(TOPICS.values()))
        temporary = cache_dir / f"{digest.hexdigest()}-{os.getpid()}.tmp.npz"
        np.savez_compressed(temporary, resources=self.resource_vectors, questions=self.question_vectors, topics=self.topic_vectors, passages=self.passage_vectors if self.passage_vectors is not None else np.empty((0, 0)), owners=getattr(self, "passage_owners", np.array([], dtype=int)))
        os.replace(temporary, filename)

    def encode(self, texts: list[str], *, public=False) -> np.ndarray:
        # Only public catalogue/skill queries are cached. Resume content is never cached.
        if public:
            # A cached catalogue query must not queue behind an unrelated private
            # model encode. Cache mutation and actual encoder work have separate
            # locks; inference remains serialized for predictable CPU/memory.
            with self.cache_lock:
                if all(text in self.embedding_cache for text in texts):
                    result = np.stack([self.embedding_cache[text] for text in texts])
                    for text in texts:
                        self.embedding_cache.move_to_end(text)
                    while len(self.embedding_cache) > 512:
                        self.embedding_cache.popitem(last=False)
                    return result
        with self.lock:
            if not public:
                return self.model.encode(texts, batch_size=self.batch_size, normalize_embeddings=True, show_progress_bar=False)
            with self.cache_lock:
                missing = list(dict.fromkeys(text for text in texts if text not in self.embedding_cache))
                known = {text: self.embedding_cache[text] for text in texts if text in self.embedding_cache}
            if missing:
                vectors = self.model.encode(missing, batch_size=self.batch_size, normalize_embeddings=True, show_progress_bar=False)
            with self.cache_lock:
                if missing:
                    known.update(zip(missing, vectors))
                self.embedding_cache.update(known)
                result = np.stack([known[text] for text in texts])
                for text in texts:
                    self.embedding_cache.move_to_end(text)
                while len(self.embedding_cache) > 512:
                    self.embedding_cache.popitem(last=False)
                return result

    def encode_queries(self, texts: list[str], *, public=False) -> np.ndarray:
        prefix = self.report.get("query_prefix", "")
        return self.encode([prefix + text for text in texts], public=public)

    def _career_vectors(self):
        metadata = json.loads((DIRECTORY / "index.json").read_text(encoding="utf8"))
        if metadata["inputs"] != content_fingerprints() or metadata["model"] != self.report["model"]:
            raise RuntimeError("Career index is stale. Run python -m ml.index_careers before building.")
        base_resources = len(self.resources) - len(metadata["resource_ids"])
        base_questions = len(self.questions) - len(metadata["question_ids"])
        if len(self.resource_vectors) != base_resources or len(self.question_vectors) != base_questions:
            raise RuntimeError("Base model catalogue does not match the career extension.")
        if [r["id"] for r in self.resources[base_resources:]] != metadata["resource_ids"] or [q["id"] for q in self.questions[base_questions:]] != metadata["question_ids"]:
            raise RuntimeError("Career index item ordering does not match the content.")
        with np.load(DIRECTORY / "vectors.npz", allow_pickle=False) as extension:
            self.resource_vectors = np.concatenate([self.resource_vectors, extension["resources"]])
            self.question_vectors = np.concatenate([self.question_vectors, extension["questions"]])
            self.topic_vectors = extension["topics"]
            self.career_role_vectors = extension["roles"]
            self.passage_vectors = np.concatenate([self.passage_vectors, extension["passages"]])
            self.passage_owners = np.concatenate([self.passage_owners, extension["owners"] + base_resources])
            self.embedding_cache.update(zip(metadata["public_queries"], extension["queries"]))

    def topic(self, name: str) -> str | None:
        return topic_for_skill(name)

    def recommend(self, request: RecommendationRequest) -> dict:
        results, unsupported = [], []
        for skill in request.skills:
            topic = self.topic(skill.name)
            candidates = [i for i, r in enumerate(self.resources) if topic in r["topics"] and not guide_for_resource(r["url"], topic)] if topic else []
            if not candidates:
                unsupported.append(skill.name)
                results.append({"skill_id": skill.id, "skill_name": skill.name, "resources": []})
                continue
            query = f"{skill.name}. {TOPICS[topic]}"
            vector = self.encode_queries([query], public=True)[0]
            if self.passage_vectors is not None:
                scores_all = vector @ self.passage_vectors.T
                scores = np.array([scores_all[self.passage_owners == i].max() for i in candidates])
            else:
                scores = vector @ self.resource_vectors[candidates].T
            order = np.argsort(-scores, kind="stable")
            selected, urls = [], set()
            for rank in order:
                r = self.resources[candidates[int(rank)]]
                if r["url"] in urls:
                    continue
                urls.add(r["url"])
                selected.append({k: r[k] for k in ["id", "title", "type", "provider", "url", "difficulty", "estimated_hours"]} | {"description": r["description"][:320], "similarity": round(float(scores[int(rank)]), 4), "source": r["source"]})
                if len(selected) >= request.limit:
                    break
            results.append({"skill_id": skill.id, "skill_name": skill.name, "resources": selected})
        return {"recommendations": results, "unsupported_skills": unsupported, "model": self.report["model"]}

    def assessment(self, request: AssessmentRequest) -> dict:
        rng = np.random.default_rng()
        pools, unsupported = [], []
        resource_scoped = request.purpose == "course" or bool(request.resource_url)
        if resource_scoped and not request.resource_url.strip():
            raise HTTPException(422, {"code": RESOURCE_ASSESSMENT_UNAVAILABLE})
        candidate_pools = []
        recent = set(request.recent_question_ids)
        seen_questions = set(request.seen_question_ids)
        seen_families = set(request.seen_family_ids)
        for skill in request.skills:
            topic = self.topic(skill.name)
            indices = [i for i, q in enumerate(self.questions) if q["id"] not in self.excluded_question_ids and topic and topic in q["topics"]]
            if resource_scoped:
                linked = resource_question_indices(self.resources, self.questions, topic, request.resource_url)
                indices = [i for i in indices if i in linked]
            else:
                indices = [i for i in indices if question_in_skill_scope(self.questions[i], topic) and self.questions[i]["id"] not in self.guide_only_question_ids]
            candidate_pools.append((skill, topic, indices))
        if request.slots:
            return self._slot_assessment(request, candidate_pools, resource_scoped, rng)
        served_levels, fallbacks = [], []
        for skill, topic, indices in candidate_pools:
            fresh = [i for i in indices if self.questions[i]["id"] not in recent]
            if not fresh and indices and request.allow_revision:
                fresh = indices
            levels = sorted({self.questions[i]["difficulty"] for i in fresh})
            requested = request.per_skill_difficulty.get(skill.id, request.difficulty)
            if not levels:
                resolved = requested
            elif requested in levels or (requested <= 2 and any(level <= 2 for level in levels)):
                resolved = requested
            else:
                resolved = min(levels, key=lambda level: (abs(level - requested), level))
            if levels and resolved != requested:
                fallbacks.append({"skill_id": skill.id, "requested": requested, "served": resolved})
            if levels:
                served_levels.append(resolved)
            candidate_pools_resolved = [i for i in fresh if (self.questions[i]["difficulty"] <= 2 if resolved <= 2 else self.questions[i]["difficulty"] == resolved)]
            skill_resolved = (skill, topic, candidate_pools_resolved, resolved)
            pools.append(skill_resolved)
        effective_difficulty = min(served_levels) if served_levels else request.difficulty
        ranked = []
        for skill, topic, candidates, resolved in pools:
            if not candidates:
                unsupported.append(skill.name)
                continue
            if resource_scoped and len(request.skills) == 1 and len(candidates) <= request.count:
                # Every eligible item fits. Ranking would add inference without changing selection.
                order = candidates
            else:
                query = f"{skill.name}. {TOPICS[topic]}. {request.context[:500]}"
                public_context = not request.context or request.context[:500] in self.public_assessment_contexts[topic]
                similarities = self.encode_queries([query], public=public_context)[0] @ self.question_vectors[candidates].T
                # Source pre/post labels and authored difficulty are estimates, not a learned ability scale.
                exposure = np.array([(.35 if self.questions[i]["id"] in seen_questions else 0) + (.2 if (self.questions[i].get("family_id") or self.questions[i]["id"]) in seen_families else 0) for i in candidates])
                scores = similarities - np.array([abs(self.questions[i]["difficulty"] - resolved) * .18 for i in candidates]) - exposure + rng.gumbel(0, .05, len(candidates))
                order = [candidates[int(i)] for i in np.argsort(-scores)]
            ranked.append({"skill": skill, "indices": order, "weight": 2 if skill.score is None or skill.score < 50 else 1, "difficulty": resolved})
        pools = ranked
        if not pools:
            if resource_scoped:
                raise HTTPException(422, {"code": RESOURCE_ASSESSMENT_UNAVAILABLE})
            raise HTTPException(422, "No question-bank coverage for the requested skills")
        selected, seen = [], set()
        focused = request.focused and not resource_scoped and len(request.skills) == 1
        if focused:
            skill = request.skills[0]
            selected = authored_focused_questions(self.topic(skill.name), effective_difficulty, rng, request.count // 2)
            for question in selected:
                question.update(skill_id=skill.id, skill_name=skill.name)
        while len(selected) < request.count:
            added = False
            for pool in pools:
                for _ in range(pool["weight"]):
                    while pool["indices"] and self.questions[pool["indices"][0]]["id"] in seen:
                        pool["indices"].pop(0)
                    if not pool["indices"] or len(selected) >= request.count:
                        break
                    q = dict(self.questions[pool["indices"].pop(0)])
                    seen.add(q["id"])
                    q["skill_id"] = pool["skill"].id
                    q["skill_name"] = pool["skill"].name
                    q["family_id"] = q.get("family_id") or q["id"]
                    q["version"] = q.get("version", 1)
                    q["option_count"] = len(q["options"])
                    # Bank objective_id values ("git-01") number questions one-to-one; they are not
                    # reusable learning objectives (D11). Only taxonomy objectives count as evidence diversity.
                    q["authoring_objective_id"] = q.pop("objective_id", None)
                    q["objective_id"] = q.get("taxonomy_objective_id") or _question_map().get(q["id"], {}).get("objective_id")
                    q["subskill_id"] = q.get("subskill_id") or _question_map().get(q["id"], {}).get("subskill_id")
                    selected.append(q)
                    added = True
            if not added:
                break
        rng.shuffle(selected)
        for question in selected:
            if "family_id" not in question:  # authored focused items
                question["family_id"] = question["id"]
                question["version"] = question.get("version", 1)
                question["option_count"] = len(question["options"])
                question.setdefault("objective_id", None)
                question.setdefault("subskill_id", None)
        return {"coverage": "full" if len(selected) >= request.count else "limited", "difficulty_fallbacks": fallbacks, "questions": selected, "difficulty": effective_difficulty, "difficultyLabel": ["", "Easy", "Moderate", "Intermediate", "Hard", "Expert"][effective_difficulty], "question_source": "explicitly linked resource questions" if resource_scoped else "focused workplace scenarios and eligible skill questions" if focused else "retrieved curriculum and original authored knowledge scenarios; practical work reviewed separately", "unsupported_skills": unsupported, "model": self.report["model"]}

    def _serving_copy(self, index: int, skill: Skill) -> dict:
        q = dict(self.questions[index])
        q["skill_id"], q["skill_name"] = skill.id, skill.name
        q["family_id"] = q.get("family_id") or q["id"]
        q["version"] = q.get("version", 1)
        q["option_count"] = len(q["options"])
        q["authoring_objective_id"] = q.pop("objective_id", None)
        q["objective_id"] = q.get("taxonomy_objective_id") or _question_map().get(q["id"], {}).get("objective_id")
        q["subskill_id"] = q.get("subskill_id") or _question_map().get(q["id"], {}).get("subskill_id")
        return q

    def _slot_assessment(self, request: AssessmentRequest, candidate_pools, resource_scoped: bool, rng) -> dict:
        """Daily blueprint fill (LE-B6). Same eligibility, exclusion and difficulty rules as the plain path.

        Slots fill in request order; unfilled capacity spills weakness -> challenge -> retention ->
        misunderstood, then to any eligible skill question ("open"). Never pads off-skill. No skill
        exceeds ceil(0.4 * count) unless nothing else is eligible.
        """
        recent, seen_q, seen_f = set(request.recent_question_ids), set(request.seen_question_ids), set(request.seen_family_ids)
        fresh_by_skill: dict[str, list[int]] = {}
        sims: dict[tuple[str, int], float] = {}
        skills = {skill.id: skill for skill, _, _ in candidate_pools}
        for skill, topic, indices in candidate_pools:
            fresh = [i for i in indices if self.questions[i]["id"] not in recent]
            if not fresh and indices and request.allow_revision:
                fresh = indices
            fresh_by_skill[skill.id] = fresh
            if fresh:
                query = f"{skill.name}. {TOPICS[topic]}. {request.context[:500]}"
                public_context = not request.context or request.context[:500] in self.public_assessment_contexts[topic]
                values = self.encode_queries([query], public=public_context)[0] @ self.question_vectors[fresh].T
                sims.update({(skill.id, i): float(v) for i, v in zip(fresh, values)})
        if not any(fresh_by_skill.values()):
            if resource_scoped:
                raise HTTPException(422, {"code": RESOURCE_ASSESSMENT_UNAVAILABLE})
            raise HTTPException(422, "No question-bank coverage for the requested skills")
        unsupported = [skill.name for skill, _, _ in candidate_pools if not fresh_by_skill[skill.id]]
        noise = {key: float(rng.gumbel(0, .05)) for key in sims}
        fallbacks: list[dict] = []

        def exposure(i):
            q = self.questions[i]
            return (.35 if q["id"] in seen_q else 0) + (.2 if (q.get("family_id") or q["id"]) in seen_f else 0)

        def requested_level(skill_id, delta):
            return min(5, max(1, request.per_skill_difficulty.get(skill_id, request.difficulty) + delta))

        def note(skill_id, requested, served):
            entry = {"skill_id": skill_id, "requested": requested, "served": served}
            if requested != served and entry not in fallbacks:
                fallbacks.append(entry)

        def ranked(skill_id, delta, pool=None, restrict_level=True):
            """Candidates of one skill at its (delta-shifted) level, best first; nearest-level fallback."""
            fresh = fresh_by_skill[skill_id] if pool is None else pool
            levels = sorted({self.questions[i]["difficulty"] for i in fresh})
            want = requested_level(skill_id, delta)
            if not levels:
                return []
            resolved = want if want in levels or (want <= 2 and any(level <= 2 for level in levels)) else min(levels, key=lambda level: (abs(level - want), level))
            if restrict_level:
                fresh = [i for i in fresh if (self.questions[i]["difficulty"] <= 2 if resolved <= 2 else self.questions[i]["difficulty"] == resolved)]
            if resolved != want:
                note(skill_id, want, resolved)
            order = sorted(fresh, key=lambda i: -(sims[(skill_id, i)] - abs(self.questions[i]["difficulty"] - resolved) * .18 - exposure(i) + noise[(skill_id, i)]))
            return [(i, skill_id) for i in order]

        def interleave(lists):
            out, depth = [], 0
            while any(depth < len(l) for l in lists):
                out += [l[depth] for l in lists if depth < len(l)]
                depth += 1
            return out

        def candidates(slot: DailySlot):
            listed = [sid for sid in (slot.skill_ids or list(skills)) if sid in skills]
            if slot.kind in ("weakness", "challenge"):
                return interleave([ranked(sid, slot.difficulty_delta) for sid in listed])
            wanted = set(slot.objective_ids)
            by_objective: dict[str, list[tuple[int, str]]] = {}
            for sid in skills:
                if slot.skill_ids and sid not in listed:
                    continue
                pool = [i for i in fresh_by_skill[sid]
                        if self.questions[i]["id"] not in recent
                        and (self.questions[i].get("taxonomy_objective_id") or _question_map().get(self.questions[i]["id"], {}).get("objective_id")) in wanted]
                for i, owner in ranked(sid, slot.difficulty_delta, pool, restrict_level=False):
                    objective = self.questions[i].get("taxonomy_objective_id") or _question_map().get(self.questions[i]["id"], {}).get("objective_id")
                    by_objective.setdefault(objective, []).append((i, owner))
            # Different question of the same objective: nearest to the requested level first, one objective at a time.
            for items in by_objective.values():
                items.sort(key=lambda item: abs(self.questions[item[0]]["difficulty"] - requested_level(item[1], slot.difficulty_delta)))
            return interleave([by_objective[o] for o in sorted(by_objective)])

        cap = (2 * request.count + 4) // 5 if sum(bool(v) for v in fresh_by_skill.values()) > 1 else request.count  # ceil(0.4 * count), integers
        selected: list[dict] = []
        used: set[str] = set()
        per_skill: dict[str, int] = {}
        slot_fill = {kind: 0 for kind in SLOT_KINDS}
        slot_fill["open"] = 0

        def take(items, n, label, enforce=True) -> int:
            taken = 0
            for i, owner in items:
                if taken >= n or len(selected) >= request.count:
                    break
                qid = self.questions[i]["id"]
                if qid in used or (enforce and per_skill.get(owner, 0) >= cap):
                    continue
                q = self._serving_copy(i, skills[owner])
                q["slot"] = label
                selected.append(q)
                used.add(qid)
                per_skill[owner] = per_skill.get(owner, 0) + 1
                slot_fill[label] += 1
                taken += 1
            return taken

        shortfall = 0
        for slot in request.slots:
            shortfall += slot.count - take(candidates(slot), slot.count, slot.kind)
        shortfall += request.count - sum(slot.count for slot in request.slots)
        # Spill unfilled capacity to the remaining slots, then to any eligible skill question.
        for kind in SPILL_ORDER:
            for slot in request.slots:
                if slot.kind == kind and shortfall > 0:
                    shortfall -= take(candidates(slot), shortfall, kind)
        open_pool = interleave([ranked(sid, 0) for sid in skills])
        everything = interleave([ranked(sid, 0, restrict_level=False) for sid in skills])
        for items, enforce in ((open_pool, True), (everything, True), (open_pool, False), (everything, False)):
            if len(selected) < request.count:
                take(items, request.count - len(selected), "open", enforce)
        rng.shuffle(selected)
        served = [q["difficulty"] for q in selected]
        effective = min(served) if served else request.difficulty
        return {"coverage": "full" if len(selected) >= request.count else "limited", "difficulty_fallbacks": fallbacks, "questions": selected, "slot_fill": {k: v for k, v in slot_fill.items() if v or k != "open"}, "difficulty": effective, "difficultyLabel": ["", "Easy", "Moderate", "Intermediate", "Hard", "Expert"][effective], "question_source": "daily blueprint from eligible skill questions", "unsupported_skills": unsupported, "model": self.report["model"]}

    def assessment_pool(self, request: AssessmentPoolRequest) -> dict:
        """Adaptive candidate pool for one skill across all levels up to max_level.

        Eligibility matches assessment() for purpose "skill" (quality exclusions,
        topic, skill scope, guide-only). Recent questions are a hard exclusion
        (D5, no revision). Order: round-robin by level; inside a level the least
        represented subskill first, then relevance minus exposure penalties.
        The only randomness is the Gumbel tie-break.
        """
        skill = request.skill
        topic = self.topic(skill.name)
        recent = set(request.recent_question_ids)
        indices = [i for i, q in enumerate(self.questions)
                   if topic and topic in q["topics"] and q["id"] not in self.excluded_question_ids
                   and question_in_skill_scope(q, topic) and q["id"] not in self.guide_only_question_ids
                   and q["id"] not in recent and q["difficulty"] <= request.max_level]
        if not indices:
            raise HTTPException(422, "No question-bank coverage for the requested skill")
        seen_questions = set(request.seen_question_ids)
        seen_families = set(request.seen_family_ids)
        similarities = self.encode_queries([f"{skill.name}. {TOPICS[topic]}"], public=True)[0] @ self.question_vectors[indices].T
        exposure = np.array([(.35 if self.questions[i]["id"] in seen_questions else 0)
                             + (.2 if (self.questions[i].get("family_id") or self.questions[i]["id"]) in seen_families else 0)
                             for i in indices])
        scores = similarities - exposure + np.random.default_rng().gumbel(0, .05, len(indices))
        by_level: dict[int, list[dict]] = {}
        for rank in np.argsort(-scores, kind="stable"):
            question = _pool_question(self.questions[indices[int(rank)]], skill)
            by_level.setdefault(question["difficulty"], []).append(question)
        levels = sorted(by_level)
        selected, per_subskill = [], {}
        while len(selected) < request.limit and any(by_level.values()):
            for level in levels:
                queue = by_level[level]
                if not queue or len(selected) >= request.limit:
                    continue
                pick = min(range(len(queue)), key=lambda k: (per_subskill.get(queue[k]["subskill_id"], 0), k))
                question = queue.pop(pick)
                per_subskill[question["subskill_id"]] = per_subskill.get(question["subskill_id"], 0) + 1
                selected.append(question)
        return {"skill_id": skill.id, "questions": selected, "levels_available": levels,
                "coverage": "full" if len(selected) >= request.limit else "limited", "model": self.report["model"]}

    def analyze(self, request: AnalysisRequest) -> dict:
        recommendations = self.recommend(request)
        by_skill = {r["skill_id"]: r["resources"] for r in recommendations["recommendations"]}
        assessed = [s for s in request.skills if s.score is not None]
        covered = [s for s in request.skills if self.topic(s.name)]
        manual = [s for s in request.skills if not self.topic(s.name)]
        gaps = sorted([s for s in request.skills if s.score is None or s.score < s.target], key=lambda s: (s.target - (s.score or 0)) * s.importance, reverse=True)
        critical = []
        for skill in gaps:
            gap = max(0, skill.target - (skill.score or 0))
            resources = by_skill.get(skill.id, [])
            available = bool(self.topic(skill.name))
            advice = (f"Use the practical activity in Career explorer to collect evidence for {skill.name}. A dedicated knowledge check is not available yet." if not available else f"Take a baseline knowledge assessment for {skill.name} before interpreting this gap." if skill.score is None else f"Practice {skill.name}, review the recommended material, then check your knowledge again.")
            critical.append({"skill": skill.name, "currentScore": skill.score or 0, "targetScore": skill.target, "gap": gap, "assessed": skill.score is not None, "severity": "unassessed" if skill.score is None else "critical" if gap >= 40 else "moderate" if gap >= 15 else "minor", "recommendation": advice, "resources": [{"title": r["title"], "type": r["type"], "provider": r["provider"], "url": r["url"]} for r in resources[:3]]})
        analysis = {"overallAssessment": f"For {request.role}, {len(assessed)} of {len(request.skills)} learning areas have assessment data. Knowledge checks cover {len(covered)} areas; {len(manual)} specialist areas need practical review. Targets guide learning and do not measure job readiness.", "strengthAreas": [s.name for s in assessed if s.score >= s.target], "criticalGaps": critical, "learningPath": [{"phase": i + 1, "title": f"Build {s.name}", "duration": "At your own pace", "focus": f"Collect practical evidence for {s.name}." if not self.topic(s.name) else f"Work toward the configured {s.target:g}/100 learning target for {s.name}.", "milestones": ["Complete the career activity", "Review your work against its rubric", "Record a private reflection"] if not self.topic(s.name) else ["Review a recommended resource", "Complete knowledge questions", "Reassess and compare with your previous result"]} for i, s in enumerate(gaps[:5])], "motivationalTip": "Build both knowledge and practical evidence. Use feedback to choose your next learning step."}
        return {"analysis": analysis, "model": self.report["model"], "unsupported_skills": recommendations["unsupported_skills"]}


engine: LearningEngine | None = None
engine_lock = threading.Lock()
resume_slots = threading.BoundedSemaphore(2)
sql_slots = threading.BoundedSemaphore(2)


@asynccontextmanager
async def lifespan(app: FastAPI):
    global engine
    if not os.environ.get("ML_SERVICE_TOKEN"):
        raise RuntimeError("ML_SERVICE_TOKEN is required. Use npm run dev or npm run dev:ml.")
    if not os.environ.get("VERCEL"):
        engine = LearningEngine()
        guests.start_cleanup()
    yield
    guests.stop.set()
    guests.sessions.clear()
    engine = None


app = FastAPI(title="SkillStitch local ML", lifespan=lifespan, docs_url=None, redoc_url=None)


@app.middleware("http")
async def private_process_telemetry(request: Request, call_next):
    started = begin_request()
    status = 500
    try:
        response = await call_next(request)
        status = response.status_code
        return response
    finally:
        finish_request(started, safe_operation(request.url.path), status)


def authorize(x_ml_token: str = Header(default="")):
    expected = os.environ.get("ML_SERVICE_TOKEN", "")
    if not expected or not secrets.compare_digest(x_ml_token, expected):
        raise HTTPException(401, "Unauthorized service request")


def get_engine() -> LearningEngine:
    global engine
    if engine is None:
        with engine_lock:
            if engine is None:
                started = begin_initialization()
                succeeded = False
                try:
                    engine = LearningEngine()
                    succeeded = True
                finally:
                    finish_initialization("learning_engine", started, succeeded)
    return engine


@app.get("/health")
def health():
    active = get_engine()
    return {"status": "ready", "model": active.report["model"], "parameters": active.report["parameters"], "embedding_dimensions": active.model.get_embedding_dimension(), "resources": len(active.resources), "questions": len(active.questions), "device": str(active.model.device), "backend": active.backend, "features": ["guest-v1", "resume-v1"]}


@app.post("/recommend", dependencies=[Depends(authorize)])
def recommend(request: RecommendationRequest):
    return get_engine().recommend(request)


@app.post("/assessment", dependencies=[Depends(authorize)])
def assessment(request: AssessmentRequest):
    return get_engine().assessment(request)


@app.post("/assessment/pool", dependencies=[Depends(authorize)])
def assessment_pool(request: AssessmentPoolRequest):
    return get_engine().assessment_pool(request)


@app.post("/analyze", dependencies=[Depends(authorize)])
def analyze(request: AnalysisRequest):
    return get_engine().analyze(request)


@app.post("/resume/parse", dependencies=[Depends(authorize)])
def resume_parse(file: UploadFile = File(...)):
    if not resume_slots.acquire(blocking=False):
        file.file.close()
        raise HTTPException(429, "Resume parser is busy. Please retry shortly.")
    try:
        data = file.file.read(MAX_BYTES + 1)
        return parse_resume(data, file.filename or "resume", get_engine())
    finally:
        file.file.close()
        resume_slots.release()


class SqlPracticeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    sql: str = Field(min_length=1, max_length=QUERY_LIMIT)


@app.post("/practical/sql", dependencies=[Depends(authorize)])
def sql_practice(request: SqlPracticeRequest):
    if not sql_slots.acquire(blocking=False):
        raise HTTPException(429, "SQL sandbox is busy")
    try:
        return evaluate_query(request.sql)
    except QueryError as error:
        raise HTTPException(400, str(error)) from None
    finally:
        sql_slots.release()


@app.post("/guest/{operation}", dependencies=[Depends(authorize)])
async def guest_operation(operation: str, request: Request, x_demo_token: str = Header(default="")):
    raw = await request.body()
    if len(raw) > 1_000_000:
        raise HTTPException(413, "Demo request too large")
    try:
        body = json.loads(raw or b"{}")
    except ValueError:
        raise HTTPException(400, "Invalid JSON")
    if not isinstance(body, dict):
        raise HTTPException(400, "Invalid request")
    if os.environ.get("VERCEL"):
        from ml.cloud_guests import execute
        from starlette.concurrency import run_in_threadpool
        return await run_in_threadpool(execute, operation, x_demo_token, body)
    if operation == "start":
        if "staff" in body:
            return guests.create_staff(body["staff"])
        role = body.get("role", 0)
        if not isinstance(role, int) or role not in range(len(CATALOGUE["roles"])):
            raise HTTPException(400, "Unknown role")
        return guests.create(role)
    if operation == "end":
        guests.end(x_demo_token)
        return {"ok": True}
    if operation == "user":
        return {"data": {"user": guests.get(x_demo_token)["user"]}, "error": None}
    if operation == "lease":
        return guests.lease(x_demo_token, body.get("tab"), body.get("release", False), body.get("sequence"))
    if operation == "query":
        return guests.query(x_demo_token, body)
    if operation == "ledger":
        return guests.ledger(x_demo_token, body)
    if operation == "practical":
        return guests.practical(x_demo_token, body)
    if operation == "practical-runs":
        return guests.practical_runs(x_demo_token, body)
    raise HTTPException(404, "Unknown demo operation")
