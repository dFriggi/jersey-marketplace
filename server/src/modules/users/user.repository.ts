import { Types } from "mongoose";
import { BaseRepository, type DatabaseDoc } from "../../core/repository/base.repository";
import { UserModel, type UserDoc } from "./user.model";
import type { Address, User } from "./user.types";

export class UserRepository extends BaseRepository<UserDoc, User> {
  constructor() {
    super(UserModel);
  }

  protected toEntity(doc: DatabaseDoc<UserDoc>): User {
    return {
      id: String(doc._id),
      name: doc.name,
      email: doc.email,
      roles: doc.roles,
      reputationScore: doc.reputationScore,
      address: toAddress(doc.address),
      createdAt: doc.createdAt,
    };
  }

  create(data: { name: string; email: string; passwordHash: string; address: Address }): Promise<User> {
    return this.insert(data);
  }

  //unico lugar onde o hash sai do repository
  async findCredentialsByEmail(email: string): Promise<{ id: string; passwordHash: string } | null> {
    const doc = await this.model
      .findOne({ email })
      .select({ passwordHash: 1 })
      .session(this.session)
      .lean<DatabaseDoc<Pick<UserDoc, "passwordHash">>>();

    return doc ? { id: String(doc._id), passwordHash: doc.passwordHash } : null;
  }

  async addReputation(userId: string, delta: number): Promise<User | null> {
    if (!Types.ObjectId.isValid(userId)) return null;

    return this.compareAndSet({ _id: new Types.ObjectId(userId) }, { $inc: { reputationScore: delta } });
  }
}

function toAddress(address: Address): Address {
  const { zipCode, street, number, complement, district, city, state } = address;
  return { zipCode, street, number, ...(complement ? { complement } : {}), district, city, state };
}
