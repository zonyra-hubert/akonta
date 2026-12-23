import pytest

from akonta_evals.figures import find_amounts, find_counts, format_amount, parse_amount, to_pesewas


class TestToPesewas:
    @pytest.mark.parametrize(
        ("number", "pesewas"),
        [("115", 11_500), ("115.00", 11_500), ("1,215.00", 121_500), ("8.78", 878), ("0.5", 50), ("19.99", 1_999)],
    )
    def test_converts_exactly(self, number: str, pesewas: int) -> None:
        assert to_pesewas(number) == pesewas

    def test_negative(self) -> None:
        assert to_pesewas("15.00", negative=True) == -1_500


class TestParseAmount:
    def test_reads_the_tools_format(self) -> None:
        assert parse_amount("GHS 1,215.00") == 121_500
        assert parse_amount("-GHS 15.00") == -1_500

    @pytest.mark.parametrize("text", ["115", "GHS115.00", "115 cedis", "GHS 1,21.00", "USD 5.00", ""])
    def test_rejects_anything_else(self, text: str) -> None:
        with pytest.raises(ValueError):
            parse_amount(text)


class TestFormatAmount:
    @pytest.mark.parametrize(
        ("pesewas", "text"), [(11_500, "GHS 115.00"), (121_500, "GHS 1,215.00"), (878, "GHS 8.78"), (-1_500, "-GHS 15.00")]
    )
    def test_matches_the_tools(self, pesewas: int, text: str) -> None:
        assert format_amount(pesewas) == text
        assert parse_amount(text) == pesewas


class TestFindAmounts:
    def test_reads_every_common_cedi_format(self) -> None:
        answer = "GHS 1,215.00 this month, GH₵465 this week, ₵115.5 today, 150 cedis yesterday and ghs 8.78 in fees."
        assert [amount.pesewas for amount in find_amounts(answer)] == [121_500, 46_500, 11_550, 15_000, 878]

    def test_keeps_the_text_as_written(self) -> None:
        assert [amount.text for amount in find_amounts("You made GHS 115.00 today.")] == ["GHS 115.00"]

    def test_reads_negative_amounts(self) -> None:
        assert [amount.pesewas for amount in find_amounts("Net was -GHS 15.00, or GHS -2.50 after refunds.")] == [
            -1_500,
            -250,
        ]

    def test_does_not_count_an_amount_twice(self) -> None:
        assert [amount.pesewas for amount in find_amounts("GHS 500 cedis")] == [50_000]

    def test_ignores_bare_numbers_dates_and_references(self) -> None:
        assert find_amounts("5 invoices, INV-0002 is 13 days overdue since 2026-12-05.") == []

    def test_does_not_read_part_of_a_longer_number(self) -> None:
        assert [amount.pesewas for amount in find_amounts("GHS 1,2345")] == []


class TestFindCounts:
    def test_reads_digits_and_words(self) -> None:
        assert find_counts("You have 5 unpaid invoices.") == {5}
        assert find_counts("Two invoices are overdue.") == {2}

    def test_skips_amounts_dates_times_decimals_and_references(self) -> None:
        answer = "INV-0002 for GHS 500.00 was due on 2026-12-05 at 14:30; AKN-2004 paid 1.5 cedis."
        assert find_counts(answer) == set()

    def test_reads_grouped_thousands_as_one_number(self) -> None:
        assert find_counts("1,250 payments") == {1_250}

    def test_does_not_mistake_words_inside_other_words(self) -> None:
        assert find_counts("Someone often tends to pay.") == set()
