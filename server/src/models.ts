// todas as models do app. Importar este arquivo registra cada uma no Mongoose,
// e o syncIndexes só cria os índices das models já registradas
import "./core/events/domain-event.model";
import "./modules/catalog/listing.model";
import "./modules/catalog/shirt.model";
import "./modules/catalog/wish.model";
import "./modules/wallet/account.model";
import "./modules/wallet/hold.model";
import "./modules/wallet/ledger-entry.model";
import "./modules/users/user.model";
import "./modules/trading/proposal.model";
import "./modules/deals/deal.model";
