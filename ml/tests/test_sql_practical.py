import pytest

from ml.sql_practical import QueryError, evaluate_query


GOOD_QUERY = """
SELECT customers.customer_id,
       COALESCE(SUM(CASE WHEN orders.state = 'paid' THEN amount_cents ELSE 0 END), 0)
FROM customers LEFT JOIN orders USING (customer_id)
GROUP BY customers.customer_id
ORDER BY customers.customer_id
"""


def test_sql_result_validates_two_datasets():
    result = evaluate_query(GOOD_QUERY)
    assert [check["passed"] for check in result["checks"]] == [True, True]
    assert result["rows"] == [(101, 1800), (102, 0), (103, 0)]
    assert [check["passed"] for check in evaluate_query(
        "SELECT 101,1800 UNION ALL SELECT 102,0 UNION ALL SELECT 103,0"
    )["checks"]] == [True, False]


@pytest.mark.parametrize("sql", [
    "UPDATE orders SET state='paid'",
    "SELECT 1; SELECT 2",
    "PRAGMA table_info(orders)",
    "ATTACH DATABASE ':memory:' AS extra",
    "SELECT name FROM sqlite_schema",
    "SELECT load_extension('foo')",
    "SELECT X'FF'",
    "SELECT 1e999",
    "WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM n) SELECT * FROM n",
])
def test_rejects_out_of_scope_sql_and_non_json_outputs(sql):
    with pytest.raises(QueryError):
        evaluate_query(sql)


def test_feedback_pinpoints_the_first_broken_requirement():
    order = evaluate_query(GOOD_QUERY.replace("ORDER BY customers.customer_id", "ORDER BY customers.customer_id DESC"))
    assert "ascending order" in order["checks"][0]["feedback"]
    coverage = evaluate_query("SELECT customer_id, SUM(amount_cents) FROM orders WHERE state='paid' GROUP BY customer_id")
    assert "keep customers" in coverage["checks"][0]["feedback"]
    totals = evaluate_query(GOOD_QUERY.replace("SUM(CASE", "SUM(DISTINCT CASE"))
    assert "Include every paid order" in totals["checks"][0]["feedback"]
    assert "all match" in evaluate_query(GOOD_QUERY)["checks"][0]["feedback"]


def test_flags_filter_and_grain_errors():
    wrongly_filtered = "SELECT customer_id, SUM(amount_cents) FROM orders WHERE state='paid' GROUP BY customer_id ORDER BY customer_id"
    assert not any(check["passed"] for check in evaluate_query(wrongly_filtered)["checks"])
    distinct_amounts = GOOD_QUERY.replace("SUM(CASE", "SUM(DISTINCT CASE")
    assert not evaluate_query(distinct_amounts)["checks"][0]["passed"]
