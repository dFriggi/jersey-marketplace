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
  ana: { name: "Ana Souza", email: "ana@jersey.test", address: address("Rua Augusta", "São Paulo", "SP", "01305000") },
  bia: {
    name: "Bia Lima",
    email: "bia@jersey.test",
    address: address("Rua do Catete", "Rio de Janeiro", "RJ", "22220000"),
  },
  caio: {
    name: "Caio Rocha",
    email: "caio@jersey.test",
    address: address("Rua da Bahia", "Belo Horizonte", "MG", "30160010"),
  },
  duda: {
    name: "Duda Alves",
    email: "duda@jersey.test",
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
  const { mediator, ana, bia, caio, duda } = userIds;

  // não existe rota para dar o papel de mediador, só o seed faz isso
  await UserModel.updateOne({ _id: mediator }, { roles: ["USER", "MEDIATOR"] });

  await deposit(ana, reais(1000));
  await deposit(caio, reais(600));
  await deposit(duda, reais(400));

  // acervos: camisas à venda e abertas para troca
  const flamengo = await registerShirt(bia, shirt({ team: "Flamengo", season: "2019" }));
  const fluminense = await registerShirt(
    bia,
    shirt({ team: "Fluminense", season: "2012", edition: "PLAYER", size: "G", condition: "Nova com etiqueta" })
  );
  await registerShirt(bia, shirt({ team: "Vasco", season: "1998", kind: "AWAY", openToTrade: true }));
  const atletico = await registerShirt(caio, shirt({ team: "Atlético Mineiro", season: "2013" }));
  const cruzeiro = await registerShirt(
    caio,
    shirt({ team: "Cruzeiro", season: "2003", kind: "THIRD", size: "G", openToTrade: true })
  );
  const corinthians = await registerShirt(ana, shirt({ team: "Corinthians", season: "2012", openToTrade: true }));
  const palmeiras = await registerShirt(ana, shirt({ team: "Palmeiras", season: "1999", kind: "AWAY", size: "G" }));
  await registerShirt(
    duda,
    shirt({ team: "Grêmio", season: "1983", condition: "Usada, com marcas do tempo", openToTrade: true })
  );
  const internacional = await registerShirt(
    duda,
    shirt({ team: "Internacional", season: "2006", kind: "GOALKEEPER", edition: "PLAYER", size: "G" })
  );
  const brasil = await registerShirt(
    duda,
    shirt({ team: "Brasil", season: "2002", league: "Seleção Brasileira", condition: "Nova com etiqueta" })
  );

  await createListing(bia, { shirtId: flamengo.id, priceCents: reais(350) });
  await createListing(bia, { shirtId: fluminense.id, priceCents: reais(420) });
  await createListing(caio, { shirtId: atletico.id, priceCents: reais(280) });
  await createListing(ana, { shirtId: palmeiras.id, priceCents: reais(300) });
  await createListing(duda, { shirtId: internacional.id, priceCents: reais(500) });
  await createListing(duda, { shirtId: brasil.id, priceCents: reais(450) });

  // a Ana comprou o Flamengo da Bia, que já enviou. Ana pode confirmar o recebimento ou relatar um problema
  const anaBuys = await createPurchaseProposal({ buyerId: ana, shirtId: flamengo.id, amountCents: reais(350) });
  const inTransit = await acceptProposal(anaBuys.id, bia);
  await shipDeal({ dealId: inTransit.dealId!, userId: bia, trackingCode: "BR123456789BR" });

  // o Caio comprou o Fluminense da Bia e relatou um problema, a disputa espera o mediador
  const caioBuys = await createPurchaseProposal({ buyerId: caio, shirtId: fluminense.id, amountCents: reais(420) });
  const disputed = await acceptProposal(caioBuys.id, bia);
  await shipDeal({ dealId: disputed.dealId!, userId: bia, trackingCode: "BR987654321BR" });
  await openDispute({ dealId: disputed.dealId!, userId: caio, reason: "A camisa chegou com a gola descosturada" });

  // propostas esperando resposta: a troca do Caio para a Ana e a compra da Duda para o Caio
  await createTradeProposal({ authorId: caio, offeredShirtIds: [cruzeiro.id], requestedShirtIds: [corinthians.id] });
  await createPurchaseProposal({ buyerId: duda, shirtId: atletico.id, amountCents: reais(280) });

  return { userIds, inTransitDealId: inTransit.dealId!, disputedDealId: disputed.dealId! };
}
