export type AnswerCounts = { correct_count: number; total_count: number };

export function summarizeAttempts(attempts: AnswerCounts[]) {
  let completed = 0;
  let correct = 0;
  let questions = 0;
  for (const attempt of attempts) {
    if (attempt.total_count <= 0 || attempt.correct_count < 0 || attempt.correct_count > attempt.total_count) continue;
    completed += 1;
    correct += attempt.correct_count;
    questions += attempt.total_count;
  }
  return { completed, correct, questions, accuracy: questions ? Math.round(100 * correct / questions) : null };
}
