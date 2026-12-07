import { Types } from "mongoose";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../../../src/app";
import { UserRepository } from "../../../src/modules/users/user.repository";
import { useTestDatabase } from "../../helpers/database";
import { anAddress } from "../../helpers/users";

const app = createApp();
const users = new UserRepository();
const ana = { name: "Ana", email: "ana@email.com", password: "senha-forte-123", address: anAddress };

describe("GET /users/:id (perfil público)", () => {
  useTestDatabase();

  it("responde 200 sem login, só com id, nome e reputação", async () => {
    const { body: registered } = await request(app).post("/auth/register").send(ana).expect(201);

    const { body } = await request(app).get(`/users/${registered.id}`).expect(200);

    expect(body).toEqual({ id: registered.id, name: "Ana", reputationScore: 100 });
  });

  it("mostra a reputação atual", async () => {
    const { body: registered } = await request(app).post("/auth/register").send(ana).expect(201);
    await users.addReputation(registered.id, 5);

    const { body } = await request(app).get(`/users/${registered.id}`).expect(200);

    expect(body.reputationScore).toBe(105);
  });

  it.each([new Types.ObjectId().toHexString(), "abc"])("responde 404 user_not_found para %s", async (id) => {
    const { body } = await request(app).get(`/users/${id}`).expect(404);

    expect(body.error.code).toBe("user_not_found");
  });

  it("não captura o /users/me: com login, ele continua devolvendo os dados da própria conta", async () => {
    await request(app).post("/auth/register").send(ana).expect(201);
    const agent = request.agent(app);
    await agent.post("/auth/login").send({ email: ana.email, password: ana.password }).expect(200);

    const { body } = await agent.get("/users/me").expect(200);

    expect(body).toMatchObject({ name: "Ana", email: "ana@email.com" });
  });
});
