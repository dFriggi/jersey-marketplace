// porta única do wallet: outros módulos e o app importam daqui
export { walletRouter } from "./wallet.routes";
export { hold, moveToEscrow, release, settle, type HoldInput } from "./wallet.service";
