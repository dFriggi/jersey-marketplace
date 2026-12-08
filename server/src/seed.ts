import { createListing, registerShirt } from "./modules/catalog/catalog.service";
import type { NewShirtInput } from "./modules/catalog/catalog.types";
import { openDispute, shipDeal } from "./modules/deals/deals.service";
import { acceptProposal, createPurchaseProposal, createTradeProposal } from "./modules/trading/proposal.service";
import { UserModel } from "./modules/users/user.model";
import type { Address } from "./modules/users/user.types";
import { register } from "./modules/users/users.service";
import { deposit } from "./modules/wallet/wallet.service";

// dados de demonstração. Tudo passa pelos services, com as mesmas regras do app.
// A senha é só de demonstração e está no README

export const DEMO_PASSWORD = "jersey-demo-123";

const address = (street: string, city: string, state: Address["state"], zipCode: string): Address => ({
  zipCode,
  street,
  number: "100",
  district: "Centro",
  city,
  state,
});

export const DEMO_USERS = {
  mediator: {
    name: "Mediação Jersey",
    email: "mediador@jersey.test",
    address: address("Rua da Mediação", "São Paulo", "SP", "01001000"),
  },
  joao: {
    name: "João Pedro Costa",
    email: "joao@jersey.test",
    address: address("Rua Augusta", "São Paulo", "SP", "01305000"),
  },
  davi: {
    name: "Davi Friggi",
    email: "davi@jersey.test",
    address: address("Rua do Catete", "Rio de Janeiro", "RJ", "22220000"),
  },
  kaio: {
    name: "Kaio Fernandes",
    email: "kaio@jersey.test",
    address: address("Rua da Bahia", "Belo Horizonte", "MG", "30160010"),
  },
  henrique: {
    name: "Henrique Bloch",
    email: "henrique@jersey.test",
    address: address("Rua da Praia", "Porto Alegre", "RS", "90010000"),
  },
} as const;

type DemoUser = keyof typeof DEMO_USERS;

const shirt = (input: Partial<NewShirtInput> & Pick<NewShirtInput, "team" | "season">): NewShirtInput => ({
  country: "Brasil",
  league: "Brasileirão",
  kind: "HOME",
  edition: "FAN",
  size: "M",
  condition: "Usada, sem defeitos",
  photos: [],
  openToTrade: false,
  ...input,
});

const reais = (value: number) => value * 100;

// as fotos ficam no front, em client/public/camisas; a camisa sem foto aparece desenhada nas cores do time
const photo = (name: string) => `/camisas/${name}.jpg`;

export interface SeedSummary {
  userIds: Record<DemoUser, string>;
  inTransitDealId: string;
  disputedDealId: string;
}

// espera um banco vazio, com os índices criados
export async function seedDemo(): Promise<SeedSummary> {
  const userIds = {} as Record<DemoUser, string>;
  for (const [key, user] of Object.entries(DEMO_USERS) as [DemoUser, (typeof DEMO_USERS)[DemoUser]][]) {
    const created = await register({ ...user, password: DEMO_PASSWORD });
    userIds[key] = created.id;
  }
  const { mediator, joao, davi, kaio, henrique } = userIds;

  // não existe rota para dar o papel de mediador, só o seed faz isso
  await UserModel.updateOne({ _id: mediator }, { roles: ["USER", "MEDIATOR"] });

  await deposit(joao, reais(1000));
  await deposit(kaio, reais(600));
  await deposit(henrique, reais(400));

  // acervos: camisas à venda e abertas para troca
  const flamengo = await registerShirt(
    davi,
    shirt({ team: "Flamengo", season: "2019", photos: [photo("flamengo-2019")] })
  );
  const fluminense = await registerShirt(
    davi,
    shirt({
      team: "Fluminense",
      season: "2012",
      kind: "THIRD",
      edition: "PLAYER",
      size: "G",
      condition: "Nova com etiqueta",
      photos: [photo("fluminense-2012")],
    })
  );
  await registerShirt(
    davi,
    shirt({ team: "Vasco", season: "1998", kind: "AWAY", openToTrade: true, photos: [photo("vasco-1998")] })
  );
  const atletico = await registerShirt(
    kaio,
    shirt({ team: "Atlético Mineiro", season: "2013", photos: [photo("atletico-mineiro-2013")] })
  );
  const cruzeiro = await registerShirt(
    kaio,
    shirt({ team: "Cruzeiro", season: "2003", size: "G", openToTrade: true, photos: [photo("cruzeiro-2003")] })
  );
  const corinthians = await registerShirt(
    joao,
    shirt({ team: "Corinthians", season: "2012", openToTrade: true, photos: [photo("corinthians-2012")] })
  );
  const palmeiras = await registerShirt(
    joao,
    shirt({ team: "Palmeiras", season: "1999", size: "G", photos: [photo("palmeiras-1999")] })
  );
  await registerShirt(
    henrique,
    shirt({ team: "Grêmio", season: "1983", condition: "Usada, com marcas do tempo", openToTrade: true })
  );
  const internacional = await registerShirt(
    henrique,
    shirt({
      team: "Internacional",
      season: "2006",
      edition: "PLAYER",
      size: "G",
      photos: [photo("internacional-2006")],
    })
  );
  const brasil = await registerShirt(
    henrique,
    shirt({
      team: "Brasil",
      season: "2002",
      league: "Seleção Brasileira",
      condition: "Nova com etiqueta",
      photos: [photo("brasil-2002")],
    })
  );

  await createListing(davi, { shirtId: flamengo.id, priceCents: reais(350) });
  await createListing(davi, { shirtId: fluminense.id, priceCents: reais(420) });
  await createListing(kaio, { shirtId: atletico.id, priceCents: reais(280) });
  await createListing(joao, { shirtId: palmeiras.id, priceCents: reais(300) });
  await createListing(henrique, { shirtId: internacional.id, priceCents: reais(500) });
  await createListing(henrique, { shirtId: brasil.id, priceCents: reais(450) });

  // o João comprou o Flamengo do Davi, que já enviou. João pode confirmar o recebimento ou relatar um problema
  const joaoBuys = await createPurchaseProposal({ buyerId: joao, shirtId: flamengo.id, amountCents: reais(350) });
  const inTransit = await acceptProposal(joaoBuys.id, davi);
  await shipDeal({ dealId: inTransit.dealId!, userId: davi, trackingCode: "BR123456789BR" });

  // o Kaio comprou o Fluminense do Davi e relatou um problema, a disputa espera o mediador
  const kaioBuys = await createPurchaseProposal({ buyerId: kaio, shirtId: fluminense.id, amountCents: reais(420) });
  const disputed = await acceptProposal(kaioBuys.id, davi);
  await shipDeal({ dealId: disputed.dealId!, userId: davi, trackingCode: "BR987654321BR" });
  await openDispute({ dealId: disputed.dealId!, userId: kaio, reason: "A camisa chegou com a gola descosturada" });

  // propostas esperando resposta: a troca do Kaio para o João e a compra do Henrique para o Kaio
  await createTradeProposal({ authorId: kaio, offeredShirtIds: [cruzeiro.id], requestedShirtIds: [corinthians.id] });
  await createPurchaseProposal({ buyerId: henrique, shirtId: atletico.id, amountCents: reais(280) });

  return { userIds, inTransitDealId: inTransit.dealId!, disputedDealId: disputed.dealId! };
}
