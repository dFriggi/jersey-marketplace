import { Types } from "mongoose";
import { describe, expect, it } from "vitest";
import { getShippingAddress } from "../../../src/modules/users";
import { register } from "../../../src/modules/users/users.service";
import { useTestDatabase } from "../../helpers/database";
import { anAddress } from "../../helpers/users";

describe("getShippingAddress", () => {
  useTestDatabase();

  it("devolve o endereço cadastrado, com o complemento", async () => {
    const address = { ...anAddress, complement: "Apto 12" };
    const user = await register({ name: "Ana", email: "ana@email.com", password: "senha-forte-123", address });

    expect(await getShippingAddress(user.id)).toEqual(address);
  });

  it("usuário que não existe responde user_not_found", async () => {
    await expect(getShippingAddress(new Types.ObjectId().toHexString())).rejects.toMatchObject({
      kind: "not_found",
      code: "user_not_found",
    });
  });
});
