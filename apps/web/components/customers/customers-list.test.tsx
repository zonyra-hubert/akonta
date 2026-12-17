import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CustomerListItem } from "@/lib/customers/customers";
import { CustomersList } from "./customers-list";

function render(...customers: Partial<CustomerListItem>[]): string {
  const rows = customers.map((customer, index) => ({
    id: `cus_${index}`,
    name: "Esi Owusu",
    email: null,
    phone: null,
    owedPesewas: 0,
    ...customer,
  }));
  return renderToStaticMarkup(<CustomersList customers={rows} />);
}

describe("CustomersList", () => {
  it("shows how to reach a customer and what they owe", () => {
    const html = render({ email: "esi@example.com", phone: "024 123 4567", owedPesewas: 45_000 });
    expect(html).toContain("esi@example.com · 024 123 4567");
    expect(html).toContain("Owes GHS 450.00");
  });

  it("leaves out what is not known or not owed", () => {
    expect(render({ phone: "024 123 4567" })).not.toContain("·");
    const html = render({});
    expect(html).toContain("No contact details");
    expect(html).not.toContain("Owes");
  });

  it("explains an empty list", () => {
    expect(render()).toContain("No customers yet");
  });
});
