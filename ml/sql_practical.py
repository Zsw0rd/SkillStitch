"""Run one entry-level SQL task against disposable, synthetic SQLite data."""
from contextlib import closing
from math import isfinite
import sqlite3
from time import monotonic

VERSION = "paid-order-rollup-v1"
QUERY_LIMIT = 4000
TABLES = {"customers": {"customer_id"}, "orders": {"customer_id", "amount_cents", "state"}}
FUNCTIONS = {"abs", "avg", "coalesce", "count", "ifnull", "iif", "max", "min", "nullif", "round", "sum", "total"}

EXAMPLES = (
    (
        [(101,), (102,), (103,)],
        [(101, 900, "paid"), (101, 900, "paid"), (101, 400, "refunded"), (102, 250, "pending")],
        [(101, 1800), (102, 0), (103, 0)],
    ),
    (
        [(201,), (203,), (209,), (211,)],
        [(209, 80, "paid"), (201, 650, "paid"), (209, 40, "paid"), (201, 300, "refunded"), (211, 15, "pending")],
        [(201, 650), (203, 0), (209, 120), (211, 0)],
    ),
)


class QueryError(ValueError):
    """A public, fixed-message query failure."""


def authorize(action, table, column, database, _trigger):
    if action == sqlite3.SQLITE_SELECT:
        return sqlite3.SQLITE_OK
    if action == sqlite3.SQLITE_READ and table in TABLES:
        # SQLite can report an empty read with no database for a table-count check.
        if (database == "main" and column in TABLES[table]) or (database in {None, "main"} and column == ""):
            return sqlite3.SQLITE_OK
    if action == sqlite3.SQLITE_FUNCTION and column in FUNCTIONS:
        return sqlite3.SQLITE_OK
    return sqlite3.SQLITE_DENY


def run_query(sql, customers, orders):
    with closing(sqlite3.connect(":memory:")) as connection:
        connection.executescript("""
            CREATE TABLE customers (customer_id INTEGER PRIMARY KEY);
            CREATE TABLE orders (customer_id INTEGER NOT NULL, amount_cents INTEGER NOT NULL, state TEXT NOT NULL);
        """)
        connection.executemany("INSERT INTO customers VALUES (?)", customers)
        connection.executemany("INSERT INTO orders VALUES (?, ?, ?)", orders)
        connection.execute("PRAGMA query_only = ON")
        connection.setlimit(sqlite3.SQLITE_LIMIT_LENGTH, 4096)
        connection.setlimit(sqlite3.SQLITE_LIMIT_SQL_LENGTH, QUERY_LIMIT * 4)
        connection.setlimit(sqlite3.SQLITE_LIMIT_COLUMN, 12)
        connection.setlimit(sqlite3.SQLITE_LIMIT_EXPR_DEPTH, 40)
        connection.setlimit(sqlite3.SQLITE_LIMIT_COMPOUND_SELECT, 8)
        connection.set_authorizer(authorize)
        deadline = monotonic() + 0.075
        ticks_remaining = 500

        def budget():
            nonlocal ticks_remaining
            ticks_remaining -= 1
            return int(ticks_remaining <= 0 or monotonic() >= deadline)

        connection.set_progress_handler(budget, 100)
        try:
            cursor = connection.execute(sql)
            if cursor.description is None:
                raise QueryError("Enter one SELECT query.")
            rows = cursor.fetchmany(51)
            if len(rows) > 50:
                raise QueryError("Your query returned too many rows. Return one row per customer.")
            if any(isinstance(value, bytes) or isinstance(value, float) and not isfinite(value) for row in rows for value in row):
                raise QueryError("Return SQL numbers, text or NULL values.")
            return [column[0] for column in cursor.description], rows
        except sqlite3.ProgrammingError:
            raise QueryError("Enter a single valid SELECT statement.") from None
        except sqlite3.Error as error:
            code = getattr(error, "sqlite_errorcode", None)
            if code == sqlite3.SQLITE_INTERRUPT:
                raise QueryError("Your query exceeded the execution limit. Try simplifying it.") from None
            if code == sqlite3.SQLITE_AUTH:
                raise QueryError("Use a read-only SELECT over the challenge tables. Only standard aggregation functions are enabled.") from None
            raise QueryError("SQLite could not run this query. Check the syntax and challenge column names.") from None


def output_feedback(columns, rows, expected):
    if len(columns) != 2:
        return "Return two columns in this order: customer ID, then the paid amount in cents."
    ids = [row[0] for row in rows]
    expected_ids = [row[0] for row in expected]
    if len(set(ids)) != len(ids):
        return "A customer appears more than once. Aggregate at one row per customer."
    if set(ids) != set(expected_ids):
        return "Check which customers are present. Start from the customer list and keep customers without a paid order."
    if dict(rows) != dict(expected):
        return "Review the amounts. Include every paid order, exclude other states, and return zero where a customer has no paid orders."
    if ids != expected_ids:
        return "The rows and amounts match. Sort the output by customer ID in ascending order."
    return "Customer coverage, paid totals and row order all match."


def evaluate_query(sql):
    if not isinstance(sql, str) or not (1 <= len(sql.strip()) <= QUERY_LIMIT) or "\x00" in sql:
        raise QueryError("Enter a single SELECT query within the text limit.")
    checks, preview = [], {}
    for index, (customers, orders, expected) in enumerate(EXAMPLES):
        columns, rows = run_query(sql, customers, orders)
        matches = len(columns) == 2 and rows == expected
        checks.append({"name": ("Example data", "Second dataset")[index], "passed": matches,
                       "feedback": output_feedback(columns, rows, expected)})
        if index == 0:
            preview = {"columns": columns, "rows": rows}
    return {"version": VERSION, "checks": checks, **preview}
