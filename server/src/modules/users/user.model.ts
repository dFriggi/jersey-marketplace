import mongoose, { model, Schema, type Model } from "mongoose";
import { BRAZILIAN_STATES, INITIAL_REPUTATION, USER_ROLES, type Address, type UserRole } from "./user.types";

export interface UserDoc {
  name: string;
  email: string;
  passwordHash: string;
  roles: UserRole[];
  reputationScore: number;
  address: Address;
  createdAt: Date;
  updatedAt: Date;
}

// subdocumento sem _id, porque o endereço é parte do usuário
const AddressSchema = new Schema<Address>(
  {
    zipCode: { type: String, required: true, match: /^\d{8}$/ },
    street: { type: String, required: true, trim: true },
    number: { type: String, required: true, trim: true },
    complement: { type: String, trim: true },
    district: { type: String, required: true, trim: true },
    city: { type: String, required: true, trim: true },
    state: { type: String, enum: BRAZILIAN_STATES, required: true },
  },
  { _id: false }
);

const UserSchema = new Schema<UserDoc>(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true },
    roles: { type: [String], enum: USER_ROLES, default: ["USER"] },
    reputationScore: {
      type: Number,
      default: INITIAL_REPUTATION,
      validate: { validator: Number.isInteger, message: "reputationScore deve ser inteiro" },
    },
    address: { type: AddressSchema, required: true },
  },
  { collection: "users", timestamps: true, versionKey: false }
);

UserSchema.index({ email: 1 }, { unique: true });

export const UserModel: Model<UserDoc> = (mongoose.models.User as Model<UserDoc>) ?? model<UserDoc>("User", UserSchema);
