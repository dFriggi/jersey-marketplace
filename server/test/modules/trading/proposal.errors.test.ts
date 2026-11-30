import { describe, expect, it } from "vitest";
import { DomainError } from "../../../src/core/errors";
import { proposalError } from "../../../src/modules/trading/proposal.errors";

describe("proposalError", () => {
  it.each([
    ["not_recipient", "forbidden"],
    ["proposal_not_pending", "conflict"],
    ["price_mismatch", "business_rule"],
    ["empty_shirt_list", "validation"],
    ["purchase_without_hold", "conflict"],
  ] as const)("%s vira DomainError do tipo %s", (code, kind) => {
    const error = proposalError(code);

    expect(error).toBeInstanceOf(DomainError);
    expect(error).toMatchObject({ kind, code });
    expect(error.message).not.toBe("");
  });

  it("leva os details da recusa", () => {
    expect(proposalError("price_mismatch", { priceCents: 35000 }).details).toEqual({ priceCents: 35000 });
  });
});
