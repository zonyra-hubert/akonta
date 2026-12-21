import { describe, expect, it } from "vitest";
import { formatGhs } from "@akonta/ledger";
import { extractFigures, normalizeText } from "./figures.js";

/** The pesewas of every amount in `text`. */
const amounts = (text: string) =>
  extractFigures(normalizeText(text)).flatMap((figure) => (figure.kind === "money" ? [figure.pesewas] : []));

describe("reading money", () => {
  it.each([
    ["GHS 1,250.00", 125_000],
    ["GHS 1250", 125_000],
    ["ghs 330.5", 33_050],
    ["GHS330.00", 33_000],
    ["GH₵ 330", 33_000],
    ["₵50", 5_000],
    ["GHC 19.99", 1_999],
    ["GHS 1.2k", 120_000],
    ["GHS 1.2 million", 120_000_000],
    ["1,250 cedis", 125_000],
    ["1,250 Ghana cedis", 125_000],
    ["330.00 GHS", 33_000],
    ["five hundred cedis", 50_000],
    ["3 cedis and 50 pesewas", 350],
    ["75 pesewas", 75],
    ["**GHS 330.00**", 33_000],
    ["GHS **330.00**", 33_000],
    ["GHS\u00a0330.00", 33_000],
    ["ＧＨＳ ３３０", 33_000],
  ])("reads %j", (text, pesewas) => {
    expect(amounts(`You made ${text} today.`)).toEqual([pesewas]);
  });

  it.each(["-GHS 25.50", "−GHS 25.50", "GHS -25.50", "-25.50 cedis"])("reads %j as negative", (text) => {
    expect(amounts(`Net revenue was ${text}.`)).toEqual([-2_550]);
  });

  it("reads back every amount the tools format", () => {
    for (const pesewas of [0, 5, 100, 123_456, -2_550, 100_000_000, 2_147_483_647]) {
      expect(amounts(`It was ${formatGhs(pesewas)}.`)).toEqual([pesewas]);
    }
  });

  it("does not take a dash between words for a minus sign", () => {
    expect(amounts("Ama Mensah - GHS 500.00")).toEqual([50_000]);
    expect(amounts("Ama Mensah – GHS 500.00")).toEqual([50_000]);
  });

  it("reads every amount in a sentence, in order", () => {
    expect(amounts("GHS 200.00 less 3.90 cedis in fees leaves GHS 196.10.")).toEqual([20_000, 390, 19_610]);
  });

  it("reports an amount with fractions of a pesewa as one no book can hold", () => {
    expect(amounts("About GHS 1.255 each")).toEqual([null]);
    expect(amounts("About 0.5 pesewas each")).toEqual([null]);
  });

  it("does not find a currency inside a word", () => {
    expect(amounts("Room NGHS 20")).toEqual([]);
  });

  it("keeps the words and position of each amount", () => {
    expect(extractFigures("You made GHS 330.00 today.")).toEqual([
      { kind: "money", pesewas: 33_000, text: "GHS 330.00", index: 9 },
    ]);
  });
});
