/** Alexis's opening message (Behaviour Guide, "Opening"), shown before the customer types. */
export const GREETING =
  "Hi, I'm Alexis, the AI support assistant. I'm happy to help, and a member of the team is available any time you'd prefer. What can I look into for you?";

/** Suggested openers on an empty conversation (Design System, "Empty conversation"). */
export const OPENERS = ["Where is my payout?", "A payment to us hasn't arrived", "I need proof of payment"];

/**
 * The greeting and openers in the languages the customer app offers (Nov 23). Alexis replies in the
 * language chosen. English, French and Nigerian Pidgin only (Tomi, Nov 23).
 */
export const GREETINGS: Record<string, string> = {
  en: GREETING,
  fr: "Bonjour, je suis Alexis, l'assistante IA du service client. Je suis là pour vous aider, et un membre de l'équipe est disponible à tout moment si vous le préférez. Que puis-je vérifier pour vous ?",
  pcm: "Hello, na me be Alexis, the AI support assistant. I dey here to help you, and if you prefer, person from our team dey available anytime. Wetin you wan make I check for you?",
};

export const OPENERS_BY_LANGUAGE: Record<string, string[]> = {
  en: OPENERS,
  fr: ["Où en est mon virement ?", "Un paiement attendu n'est pas arrivé", "J'ai besoin d'une preuve de paiement"],
  pcm: ["Where my payout dey?", "Payment wey dem send us never land", "I need proof of payment"],
};

/**
 * Openers by who is chatting (Tomi, Nov 27: they didn't change between a merchant and a personal account): a business
 * account (the ones above), a personal account, and someone who paid a merchant and has no account (a payer).
 */
export type CustomerKind = "business" | "personal" | "payer" | "telco" | "insurance" | "commerce" | "rides" | "food" | "gaming";
export const OPENERS_BY_KIND: Record<CustomerKind, Record<string, string[]>> = {
  business: OPENERS_BY_LANGUAGE,
  // English only (Tomi, Nov 27): new options aren't translated; other languages fall back to these.
  personal: { en: ["My card payment failed but I was debited", "I was charged twice", "Where is my transfer?", "Why was my verification rejected?"] },
  payer: { en: ["I paid by transfer but the merchant says nothing arrived", "I was charged but my order failed", "Where is my refund?"] },
  // A subscriber of the Demo telco (Part C step 4).
  telco: { en: ["My data bundle didn't arrive", "Why is my bill so high?", "My home internet is down", "I lost my phone"] },
  // A customer of the Demo insurer (Part C step 4 for insurance).
  insurance: { en: ["I had an accident and need to claim", "My premium payment failed", "Where is my claim?", "I need my insurance certificate"] },
  // A customer of the Demo shop (Part C step 4 for online commerce).
  commerce: { en: ["Where is my order?", "I want to return something", "I was charged twice", "My voucher didn't work"] },
  // A rider or a driver of Demo rides, a customer, courier or restaurant of Demo food (Dec 9).
  rides: { en: ["I was charged more than the fare I was quoted", "Why was I charged a cancellation fee?", "I left my bag in the car", "I didn't feel safe on my trip"] },
  food: { en: ["Where's my food?", "Something is missing from my order", "I want to cancel my order", "My food arrived cold and spilled"] },
  // A player of the Demo gaming company (Part C step 4 for gaming and prediction markets).
  gaming: { en: ["My withdrawal hasn't arrived", "My deposit isn't showing", "Why hasn't my bet settled?", "I want to set a deposit limit"] },
};

export function openersFor(kind: CustomerKind, language: string): string[] {
  return OPENERS_BY_KIND[kind][language] ?? OPENERS_BY_KIND[kind].en;
}

export const LANGUAGE_NAMES: [string, string][] = [["en", "English"], ["fr", "Français"], ["pcm", "Naijá (Pidgin)"]];
