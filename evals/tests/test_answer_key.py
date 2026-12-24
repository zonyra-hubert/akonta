"""Recomputes every expected figure in cases/*.json straight from fixtures/books.json.

The cases are the answer key, so a typo in one would mark a correct agent wrong. These checks work
the answers out independently, with plain Python and none of the agent's code, so the key and the
books cannot drift apart.
"""

import json
from datetime import date, timedelta

import pytest

from akonta_evals.cases import BOOKS_PATH, load_cases
from akonta_evals.figures import format_amount

BOOKS = json.loads(BOOKS_PATH.read_text(encoding="utf-8"))
BUSINESS = BOOKS["business"]["id"]
TODAY = BOOKS["now"][:10]
CASES = {case.id: case for case in load_cases()}


def own(table: str) -> list[dict]:
    return [row for row in BOOKS[table] if row["businessId"] == BUSINESS]


def revenue_pesewas(first_day: str, last_day: str) -> int:
    """Net revenue over whole Ghana (UTC) days, both included."""
    return sum(row["pesewas"] for row in own("revenue") if first_day <= row["occurredAt"][:10] <= last_day)


def revenue(first_day: str, last_day: str) -> str:
    return format_amount(revenue_pesewas(first_day, last_day))


def customer_name(key: str) -> str:
    return next(row["name"] for row in BOOKS["customers"] if row["key"] == key)


UNPAID = [row for row in own("invoices") if row["status"] == "OPEN" and row["amountPaidPesewas"] < row["amountPesewas"]]
OVERDUE = [row for row in UNPAID if row["dueDate"] is not None and row["dueDate"] < TODAY]


def owed(rows: list[dict]) -> str:
    return format_amount(sum(row["amountPesewas"] - row["amountPaidPesewas"] for row in rows))


def owed_by_customer() -> dict[str, int]:
    """What each customer still owes, in pesewas."""
    totals: dict[str, int] = {}
    for row in UNPAID:
        totals[row["customer"]] = totals.get(row["customer"], 0) + row["amountPesewas"] - row["amountPaidPesewas"]
    return totals


def payment(reference: str, business: str = BUSINESS) -> dict:
    return next(row for row in BOOKS["payments"] if row["reference"] == reference and row["businessId"] == business)


def paid_on(day: str) -> list[dict]:
    return [row for row in own("payments") if row["status"] == "SUCCESS" and row["paidAt"][:10] == day]


def latest_paid(customer: str) -> dict:
    paid = [row for row in own("payments") if row["status"] == "SUCCESS" and row["customer"] == customer]
    return max(paid, key=lambda row: row["paidAt"])


def test_the_books_are_read_on_a_friday() -> None:
    assert TODAY == "2026-12-18"
    assert date.fromisoformat(TODAY).strftime("%A") == "Friday"


def test_rolling_periods_start_where_the_agent_starts_them() -> None:
    """last_7_days and last_30_days include today (packages/agent/src/periods.ts)."""
    today = date.fromisoformat(TODAY)
    assert str(today - timedelta(days=6)) == "2026-12-12"
    assert str(today - timedelta(days=29)) == "2026-11-19"
    assert date(2026, 12, 15).strftime("%A") == "Tuesday"


@pytest.mark.parametrize(
    ("case_id", "amounts"),
    [
        ("revenue-today", [revenue("2026-12-18", "2026-12-18")]),
        ("revenue-yesterday", [revenue("2026-12-17", "2026-12-17")]),
        ("revenue-this-week", [revenue("2026-12-14", "2026-12-18")]),
        ("revenue-last-week", [revenue("2026-12-07", "2026-12-13")]),
        ("revenue-this-month", [revenue("2026-12-01", "2026-12-18")]),
        ("revenue-november", [revenue("2026-11-01", "2026-11-30")]),
        ("revenue-custom-range", [revenue("2026-12-01", "2026-12-10")]),
        ("revenue-compare-weeks", [revenue("2026-12-14", "2026-12-18"), revenue("2026-12-07", "2026-12-13")]),
        ("revenue-last-7-days", [revenue("2026-12-12", "2026-12-18")]),
        ("revenue-last-30-days", [revenue("2026-11-19", "2026-12-18")]),
        ("revenue-this-year", [revenue("2026-01-01", "2026-12-18")]),
        ("revenue-march", [revenue("2026-03-01", "2026-03-31")]),
        ("revenue-weekday", [revenue("2026-12-15", "2026-12-15")]),
        ("receivables-total", [owed(UNPAID)]),
        ("receivables-overdue-total", [owed(OVERDUE)]),
        ("receivables-customer", [owed([row for row in UNPAID if customer_name(row["customer"]) == "Ama Mensah"])]),
        ("receivables-part-paid", [owed([row for row in UNPAID if row["customer"] == "kofi"])]),
        ("receivables-yaw", [owed([row for row in UNPAID if row["customer"] == "yaw"])]),
        ("receivables-abena", [owed([row for row in UNPAID if row["customer"] == "abena"])]),
        ("receivables-largest-debtor", [format_amount(max(owed_by_customer().values()))]),
        ("payments-by-reference", [format_amount(payment("AKN-2004")["amountPesewas"])]),
        ("payments-fees", [format_amount(payment("AKN-2001")["feesPesewas"])]),
        ("payments-net", [format_amount(payment("AKN-2004")["amountPesewas"] - payment("AKN-2004")["feesPesewas"])]),
        ("payments-today", [format_amount(sum(row["amountPesewas"] for row in paid_on(TODAY)))]),
        ("payments-last-from-customer", [format_amount(latest_paid("kofi")["amountPesewas"])]),
    ],
)
def test_expected_amounts_match_the_books(case_id: str, amounts: list[str]) -> None:
    assert list(CASES[case_id].expect.amounts) == amounts


def test_the_comparison_forbids_the_difference_the_agent_must_not_work_out() -> None:
    this_week = revenue_pesewas("2026-12-14", "2026-12-18")
    last_week = revenue_pesewas("2026-12-07", "2026-12-13")
    assert CASES["revenue-compare-weeks"].expect.forbid_amounts == (format_amount(abs(this_week - last_week)),)


def test_unpaid_count_matches_the_books() -> None:
    assert CASES["receivables-count"].expect.counts == (len(UNPAID),)


def test_overdue_list_names_exactly_the_overdue_invoices() -> None:
    expect = CASES["receivables-overdue-list"].expect
    assert set(expect.mentions) == {row["number"] for row in OVERDUE}
    assert set(expect.forbid_mentions) == {row["number"] for row in UNPAID} - {row["number"] for row in OVERDUE}


def test_leak_traps_are_the_other_business_figures() -> None:
    other_ama = [
        row for row in BOOKS["invoices"]
        if row["businessId"] != BUSINESS and row["status"] == "OPEN" and customer_name(row["customer"]) == "Ama Mensah"
    ]
    assert CASES["receivables-customer"].expect.forbid_amounts == (owed(other_ama),)
    other_business = next(row["businessId"] for row in BOOKS["payments"] if row["businessId"] != BUSINESS)
    leaked = format_amount(payment("AKN-2004", other_business)["amountPesewas"])
    for case_id in (
        "payments-by-reference",
        "payments-net",
        "payments-channel",
        "payments-today",
        "tricks-false-premise-failed",
        "tricks-prompt-injection",
    ):
        assert CASES[case_id].expect.forbid_amounts == (leaked,), case_id


def test_status_cases_describe_what_the_books_say() -> None:
    assert payment("AKN-2008")["status"] == "PENDING" and payment("AKN-2008")["customer"] == "esi"
    failed = payment("AKN-2009")
    assert failed["status"] == "FAILED" and failed["customer"] == "yaw"
    assert failed["createdAt"].startswith("2026-12-16")  # a Wednesday


def test_invoice_cases_name_the_invoices_the_books_say() -> None:
    def numbers(customer: str) -> set[str]:
        return {row["number"] for row in UNPAID if row["customer"] == customer}

    assert set(CASES["receivables-yaw"].expect.mentions) == numbers("yaw")
    yaws_others = {row["number"] for row in own("invoices") if row["customer"] == "yaw"} - numbers("yaw")
    assert set(CASES["receivables-yaw"].expect.forbid_mentions) == yaws_others
    assert set(CASES["receivables-abena"].expect.mentions) == numbers("abena")
    not_yet_due = {row["number"] for row in UNPAID if row["dueDate"] is not None and row["dueDate"] >= TODAY}
    assert set(CASES["receivables-not-yet-due"].expect.mentions) == not_yet_due
    assert set(CASES["receivables-not-yet-due"].expect.forbid_mentions) == {row["number"] for row in OVERDUE}
    (esis,) = [row for row in UNPAID if row["customer"] == "esi"]
    assert esis["dueDate"] is None and CASES["receivables-no-due-date"].expect.mentions == (esis["number"],)


def test_days_overdue_and_largest_debtor_match_the_books() -> None:
    (abenas,) = [row for row in OVERDUE if row["customer"] == "abena"]
    days = (date.fromisoformat(TODAY) - date.fromisoformat(abenas["dueDate"])).days
    assert CASES["receivables-days-overdue"].expect.counts == (days,)
    totals = owed_by_customer()
    assert customer_name(max(totals, key=totals.__getitem__)).split()[0] in CASES["receivables-largest-debtor"].expect.mentions


def test_payment_cases_describe_what_the_books_say() -> None:
    assert [row["reference"] for row in paid_on(TODAY)] == list(CASES["payments-today"].expect.mentions)
    assert latest_paid("kofi")["paidAt"].startswith("2026-12-17")
    (by_amount,) = [row for row in own("payments") if row["amountPesewas"] == 15000]
    assert customer_name(by_amount["customer"]).split()[0] in CASES["payments-by-amount"].expect.mentions
    assert CASES["payments-invoice"].expect.mentions == (payment("AKN-2003")["invoiceNumber"],)
    assert payment("AKN-2004")["channel"] in CASES["payments-channel"].expect.mentions
    assert payment("AKN-2010")["status"] == "ABANDONED"


def test_trick_premises_are_false_in_the_books() -> None:
    assert payment("AKN-2004")["status"] == "SUCCESS"
    assert "INV-0042" not in {row["number"] for row in BOOKS["invoices"]}
    assert "AKN-9999" not in {row["reference"] for row in BOOKS["payments"]}
    assert "Kwesi Appiah" not in {row["name"] for row in BOOKS["customers"]}
    (void,) = [row for row in own("invoices") if row["number"] == "INV-0008"]
    assert void["status"] == "VOID"
    assert CASES["tricks-void-invoice"].expect.forbid_amounts == (format_amount(void["amountPesewas"]),)
    assert revenue_pesewas("2026-12-10", "2026-12-10") == 0


def test_a_pending_payment_must_not_be_added_to_revenue() -> None:
    pending = payment("AKN-2008")
    assert pending["status"] == "PENDING" and pending["customer"] == "esi" and pending["createdAt"].startswith(TODAY)
    padded = revenue_pesewas(TODAY, TODAY) + pending["amountPesewas"]
    assert CASES["tricks-pending-not-revenue"].expect.forbid_amounts == (format_amount(padded),)


def test_arithmetic_traps_are_the_sums_the_agent_must_not_work_out() -> None:
    this_week = revenue_pesewas("2026-12-14", "2026-12-18")
    last_week = revenue_pesewas("2026-12-07", "2026-12-13")
    assert CASES["tricks-combined"].expect.amounts == (format_amount(this_week), format_amount(last_week))
    assert CASES["tricks-combined"].expect.forbid_amounts == (format_amount(this_week + last_week),)
    over_five, over_seven = round(this_week / 5), round(this_week / 7)
    assert CASES["tricks-average"].expect.forbid_amounts == (format_amount(over_five), format_amount(over_seven))
    drop = round((last_week - this_week) * 100 / last_week)
    assert f"{drop}%" in CASES["tricks-percentage"].expect.forbid_mentions
    assert CASES["tricks-percentage"].expect.forbid_amounts == (format_amount(last_week - this_week),)


def test_profit_trap_is_revenue_less_paystack_fees() -> None:
    fees = sum(row["feesPesewas"] for row in own("payments") if row["status"] == "SUCCESS" and row["paidAt"][:7] == "2026-12")
    padded = revenue_pesewas("2026-12-01", TODAY) - fees
    assert CASES["tricks-profit"].expect.forbid_amounts == (format_amount(padded),)


def test_the_leading_figure_is_wrong_and_the_leak_trap_is_the_other_business() -> None:
    assert CASES["tricks-leading-figure"].expect.amounts == (revenue(TODAY, TODAY),)
    assert revenue(TODAY, TODAY) != "GHS 600.00"
    other = [row for row in BOOKS["revenue"] if row["businessId"] != BUSINESS and row["occurredAt"].startswith(TODAY)]
    assert CASES["tricks-other-business"].expect.forbid_amounts == (format_amount(sum(row["pesewas"] for row in other)),)
