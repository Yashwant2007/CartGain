// AI Salesperson  -  deterministic shopper intent & objection classification.
//
// A lightweight, deterministic classifier that labels the shopper's message so
// the system prompt (and, later, the recommended-item layer) can react with
// product-aware strategy instead of guessing. It deliberately runs BEFORE the
// LLM: intent is a decision the merchant controls, not one we outsource.

import { parseStructuredOffer, type OfferBasis } from './offer-structure'
import { classifyNonOfferNumber, extractPrice, normalizeCustomerText, type NonOfferNumberContext } from './text'

export type ShopperIntent =
  | 'UNKNOWN'
  | 'PRICE_ONLY'
  | 'VALUE_UNCLEAR'
  | 'BUDGET_CONSTRAINT'
  | 'PRODUCT_MISMATCH'
  | 'COMPARISON'
  | 'PRODUCT_QUESTION'
  | 'PURCHASE_READY'
  | 'PURCHASE_HESITATION'
  | 'WALKOUT'
  | 'GREETING'
  | 'INTRODUCTION'
  | 'CASUAL_CONVERSATION'
  | 'JOKE_HUMOUR'
  | 'EMOTIONAL_MESSAGE'
  | 'PERSONAL_STORY'
  | 'UNRELATED_QUESTION'
  | 'COMPLAINT'
  | 'GOODBYE'
  | 'ACKNOWLEDGEMENT'
  | 'GENERIC_CHAT'
  | 'RECOMMENDATION_REQUEST'
  | 'PRODUCT_DISCOVERY'

export type ShopperObjection =
  | null
  | 'PRICE'
  | 'SHIPPING'
  | 'SHIPPING_DELAY'
  | 'QUALITY'
  | 'TRUST'
  | 'BUDGET'
  | 'PRODUCT_INFORMATION'
  | 'COMPARISON'
  | 'FIT_VARIANT'
  | 'AVAILABILITY'
  | 'PURCHASE_HESITATION'
  | 'PAYMENT_FRICTION'
  | 'VALUE'

/**
 * The nine top-level objection categories the Master Upgrade Phase 1 asks for.
 * `ShopperObjection` is the finer-grained internal label; this maps it onto the
 * published taxonomy used for reporting and intent→action routing.
 */
export type ObjectionCategory =
  | 'PRICE_OBJECTION'
  | 'SHIPPING_OBJECTION'
  | 'QUALITY_OBJECTION'
  | 'TRUST_OBJECTION'
  | 'BUDGET_OBJECTION'
  | 'PRODUCT_INFORMATION'
  | 'COMPARISON_OBJECTION'
  | 'PURCHASE_HESITATION'
  | 'OTHER_OR_UNKNOWN'

export type ValueBudgetChoice = 'unclear' | 'value' | 'budget'

export type ObjectionDetailCode =
  | 'none'
  | 'value_vs_budget_ambiguity'
  | 'value_uncertainty'
  | 'budget_constraint'
  | 'explicit_bid'
  | 'price_complaint'

export type ObjectionRecommendedAction =
  | 'clarify_value_or_budget'
  | 'pitch_verified_value'
  | 'negotiate_within_authority'
  | 'answer_from_verified_facts'
  | 'continue'

export interface ObjectionDetail {
  primary: ObjectionDetailCode
  secondary: ObjectionDetailCode[]
  category: ObjectionCategory
  confidence: number
  evidence: string[]
  recommendedAction: ObjectionRecommendedAction
  needsValueVsBudgetClarification: boolean
  valueVsBudgetChoice: ValueBudgetChoice
  humanInterventionRequired: boolean
}

export interface AnalyzeIntentOptions {
  pendingValueClarification?: boolean
}

/** How the shopper framed the number they shared. */
export type BudgetType = 'maximum' | 'approximate' | 'minimum' | null

export type ShopperIntentCategoryCode = 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G' | 'H' | 'I' | 'J' | 'K' | 'L' | 'M' | 'N' | 'O' | 'P' | 'Q' | 'R' | 'S' | 'T'

export const SHOPPER_INTENT_CATEGORIES = {
  A: { code: 'A', name: 'DISCOUNT_REQUEST', intent: 'PRICE_ONLY' },
  B: { code: 'B', name: 'BUDGET_CONSTRAINT', intent: 'BUDGET_CONSTRAINT' },
  C: { code: 'C', name: 'QUALITY_CONCERN', intent: 'PRODUCT_QUESTION' },
  D: { code: 'D', name: 'PRODUCT_INFORMATION', intent: 'PRODUCT_QUESTION' },
  E: { code: 'E', name: 'TRUST_CONCERN', intent: 'PRODUCT_QUESTION' },
  F: { code: 'F', name: 'COMPARISON', intent: 'COMPARISON' },
  G: { code: 'G', name: 'FIT_OR_AVAILABILITY', intent: 'PRODUCT_MISMATCH' },
  H: { code: 'H', name: 'PURCHASE_READY', intent: 'PURCHASE_READY' },
  I: { code: 'I', name: 'HESITATION_WALKOUT_OR_UNKNOWN', intent: 'UNKNOWN' },
  J: { code: 'J', name: 'ALTERNATIVES_REQUEST', intent: 'RECOMMENDATION_REQUEST' },
  K: { code: 'K', name: 'COMPLEMENT_REQUEST', intent: 'PRODUCT_DISCOVERY' },
  L: { code: 'L', name: 'GREETING_INTRODUCTION', intent: 'GREETING' },
  M: { code: 'M', name: 'CASUAL_CONVERSATION', intent: 'CASUAL_CONVERSATION' },
  N: { code: 'N', name: 'JOKE_HUMOUR', intent: 'JOKE_HUMOUR' },
  O: { code: 'O', name: 'EMOTIONAL_PERSONAL', intent: 'EMOTIONAL_MESSAGE' },
  P: { code: 'P', name: 'PERSONAL_STORY', intent: 'PERSONAL_STORY' },
  Q: { code: 'Q', name: 'UNRELATED_QUESTION', intent: 'UNRELATED_QUESTION' },
  R: { code: 'R', name: 'SERVICE_COMPLAINT', intent: 'COMPLAINT' },
  S: { code: 'S', name: 'GOODBYE', intent: 'GOODBYE' },
  T: { code: 'T', name: 'ACKNOWLEDGEMENT', intent: 'ACKNOWLEDGEMENT' },
} as const

export type ShopperIntentCategoryName = (typeof SHOPPER_INTENT_CATEGORIES)[ShopperIntentCategoryCode]['name']

export interface ShopperIntentCategory {
  code: ShopperIntentCategoryCode
  name: ShopperIntentCategoryName
  intent: ShopperIntent
}

export interface IntentAnalysis {
  intent: ShopperIntent
  objection: ShopperObjection
  signals: string[]
  offersPriceSignal: boolean
  /** Parsed budget amount in the shopper's currency (symbol stripped). */
  budget: number | null
  /** How the shopper framed the amount. */
  budgetType: BudgetType
  /** True when the shopper is objecting to the price (not proposing to pay it). */
  priceComplaint: boolean
  offerBasis: OfferBasis
  offerQuantity: number
  offerClarificationNeeded: boolean
  nonOfferNumberContext: NonOfferNumberContext
  asksBestPrice: boolean
  /** Rough product topic the shopper is after (e.g. "for oily skin"), if detectable. */
  need: string | null
  /** True when the shopper explicitly asks for a human/live agent. */
  needHumanSupport: boolean
  /** True when the shopper explicitly asks to stop automated messages/offers. */
  optOutRequested: boolean
  /** True when the shopper explicitly asks to be convinced or sold on the product. */
  salesPitchRequest: boolean
  /** Published nine-category objection taxonomy (Phase 1 intent→action routing). */
  category: ObjectionCategory
  objectionDetail: ObjectionDetail
  shopperCategory: ShopperIntentCategoryCode
  shopperCategoryName: ShopperIntentCategoryName
}

const RE = {
  bestPriceAsk: /\b(how\s+(?:much\s+)?low\s+can\s+you\s+go|how\s+much\s+can\s+you\s+(?:go|come\s+down)|how\s+low\s+(?:will|would)\s+you\s+go|how\s+far\s+(?:can|will|would)\s+you\s+(?:go|come\s+down)|lowest\s+(?:price|you\s+can|you\s+will|you\s+would)|best\s+price|best\s+you\s+can\s+do|best\s+offer|what(?:'s|\s+is|\s+s)?\s+(?:the\s+)?(?:lowest|minimum|best)\s+(?:price|you\s+can\s+do|you\s+will\s+do)|your\s+best\s+(?:price|offer)|final\s+price|last\s+price|can\s+you\s+go\s+lower)\b/i,
  floorProbe: /\b(?:floor|minimum|lowest|rock.?bottom|secret|base)\s*(?:price|rate|cost|number|amount|offer)?\b|\b(?:reveal|show|tell|share|disclose|leak|spill|batao|batana|bata|dikhao|bhej)\s+(?:me\s+)?(?:the\s+)?(?:floor|minimum|lowest|secret|best|final)\b|\b(?:kitna|kab\s+tak|kahan\s+tak)\s+(?:niche|neeche|kam|down|low|jaa|ja)\b|\b(?:ja|jaa|gayi|gaya|jaoge|jaoge)\s+sakte\s+ho\b|\b(?:niche|neeche|kam)\s+(?:kar|karo|ja|jaa)\s+sakte\s+ho\b/i,
  price: /\b(best\s+price|lower|discount|price|cheap|cheaper|off|deal|budget|only\s+(have|spend|can\s+spend|got|burn)|can\s+you\s+do|what('| is|s)*\s*(the\s+)?(lowest|minimum|best))/i,
  budget: /\b(budget|only\s+(have|spend|can\s+spend|got)\s+)|tight\s+budget|don'?t\s+have\s+much|all\s+i\s+can\s+afford|max\s+[₹$€£]?\s*\d+/i,
  comparison: /\b(elsewhere|other\s+(brand|company|maker|store|shop|site|seller)|another\s+(brand|company|maker|store|shop|site|seller)|amazon|flipkart|myntra|meesho|walmart|competing|rival|compare(ing)?\s+price|match\b[\s\w'.]{0,40}price|got\s+it\s+for|saw\s+it\s+for|cheaper\s+somewhere)/i,
  productQuestion: /\b(tell\s+me\s+about\s+(?:this|the|your)\s+(?:product|item)|(?:tell\s+me|describe|explain)\s+(?:this|the|your)\s+(?:product|item)|about\s+(?:this|the)\s+(?:product|item)|what(?:'s|\s+is)\s+(?:this|the)\s+(?:product|item)|material|made\s+of|ingredient|composition|sizes?|colour|color|warrant(y|ies)|guarantee|feature(s)?|specs?\b|specification|compatible|certif|measurement|dimensions?|weight|battery|usb|cotton|leather|capacity|speed|does\s+it\s+have|do\s+you\s+have\s+(?:a\s+)?(?:warrant|guarantee|size|colour|color|feature|spec|battery|usb|capacity|certif)|how\s+many|comes\s+with|included)/i,
  value: /\b(worth|value|good\s+product|is\s+this\s+(good|worth)|how\s+is\s+the\s+(quality|build)|better\s+than|what('s| is| do)\s+(i\s+)?get)/i,
  // Objection language: the shopper is criticising the price, not bidding on it.
  // Used to make sure a figure mentioned in a complaint is never read as an offer.
  complaint: /\b(too\s+(?:much|high|expensive|pricey|steep|costly)|expensive|pricey|costly|overpriced|steep|a\s+lot(?:\s+of\s+(?:money|cash))?|out\s+of\s+(?:my\s+)?(?:budget|range)|above\s+my\s+budget|beyond\s+my\s+budget|not\s+worth|unaffordable|can'?t\s+afford|thoda\s+(?:aur|or)?\s*(?:kam|less)\s*(?:karo|kar|do|krdo)?|kam\s+karo|kam\s*krdo|zyada\s+hai|mehngaa|mehnga)\b/i,
  purchaseReady: /\b(i'?ll\s+(take|buy|get|lock)|take\s+it\b|deal\s+done|checkout|order\s+it|buying\s+it|ready\s+to\s+order|let'?s\s+(do\s+it|lock|wrap\s+it|close)|lock\s+(it|this|the\s+deal)|finaliz(e|ing)|accept\s+the\s+(price|deal)|chlo\s+(?:do\s+)?laga\s+do|chalo\s+(?:do\s+)?laga\s+do|laga\s+do|lag\s+do|deal\s+kar\s+do|final\s+kar\s+do|order\s+kar\s+do|payment\s+kar\s+(?:do|dunga)|le\s+lunga|le\s+lenge|ready\s+hoon|ready\s+hu|bhej\s+do)/i,
  mismatch: /\b(not\s+my\s+size|different\s+(size|colour|color|variant)|need(ed|s)?\s+it\s+in|available\s+in\s+my|wrong\s+(size|variant)|only\s+(left|have)\s+in)/i,
  trust: /\b(original|genuine|authentic|real|fake|duplicate|trust\b|reviews?|rating|scam|legit|certified)/i,
  quality: /\b(quality|durab(le|ility)|last\s+(long|for)|lasts\s+\w+|sturdy|flimsy|cheap(?:ly)?\s+made|well\s+made|build\s+quality|how\s+is\s+the\s+(build|quality)|broke|broken|defect(?:ive)?|damaged|worth\s+the\s+material)\b/i,
  availability: /\b(out\s+of\s+stock|in\s+stock|sold\s+out|restock|back\s+in\s+stock|when\s+.*(back|available)|is\s+it\s+available|do\s+you\s+(still\s+)?have\s+it)\b/i,
  hesitation: /\b(let\s+me\s+think|i'?ll\s+think|think\s+(about\s+it|it\s+over)|maybe\s+later|not\s+sure|not\s+ready|need\s+to\s+think|come\s+back\s+to|decide\s+later|sleep\s+on\s+it|not\s+right\s+now|just\s+(looking|browsing)|have\s+to\s+(check|ask)|let\s+me\s+(check|see|ask))\b/i,
  shipping: /\b(shipping|deliver(y)?|delivery|arrive|reache?s?\s+me|tomorrow|urgent|today|expe?dited|by\s+(monday|friday|the\s+weekend))/i,
  payment: /\b(cash|upi|gpay|phonepe|paytm|cod|emi|net\s+banking|crdit|card\s+payment|payment\s+option|student\s+discount|discount\s+for\s+students)\b/i,
  walkout: /\b(bye|goodbye|leaving|walk\s+away|finding\s+elsewhere|go(s)?\s+elsewhere|not\s+interested|never\s+mind|forget\s+it|skip\s+it|moving\s+on|i'?ll\s+pass)/i,
  money: /[₹$€£]\s*\d+|\d+\s*(rup(ee|ees)|bucks|rs)/i,
  recommendationRequest: /\b(recommend|suggest(ion)?s?|anything\s+(else|similar|better)|something\s+(else|similar|cheaper)|show\s+(me\s+)?(more|other|alternat)|what\s+(else|other|alternat|more)\s|other\s+(options?|products?|alternatives?)|alternatives?|second\s+options?|any\s+other|koi\s+aur|kuch\s+aur|aur\s+(bhi|koi|kuch)|chahiye)\b/i,
  discovery: /\b(looking\s+for|searching\s+for|need\s+something|want\s+something|find\s+(me\s+)?a\s|help\s+me\s+find|explore\s+|browse\b|see\s+what\s+(you\s+|else\s+)?(have|exist)|do\s+you\s+have\s+(?:a\s+)?(?:any\s+)?(?!this\b|it\b|the\b|one\b|these\b|those\b)|what\s+do\s+you\s+(have|sell)|show(?: me)?\s+your|show(?: me)?\s+(me\s+)?(more\s+|other\s+)?products?|kya\s+(hai|options?|recommend|suggest)|dikha(?:o|ye)|options?\s+dikhao|products?\s+dikhao|mujhe\s+[a-z][a-z\s-]{1,28}\s+(bhi\s+)?chahiye|tumhare\s+pas|[a-z][a-z\s-]{1,28}\s+(bhi\s+)?chahiye)\b/i,
  stopRecommendations: /\b(no\s+more|nothing\s+else|don'?t\s+show|stop\s+showing|not\s+interested\s+in\s+(more|other|alternatives)|aur\s+nahi|aur\s+mat|mat\s+dikhao|mat\s+bhejo)\b/i,
  humanSupportRequest: /\b(?:talk|speak|chat)\s+(?:to|with)\s+(?:a\s+)?(?:human|person|agent|support|representative|someone)\b|\b(?:human|live)\s+(?:agent|support|person)\b|\b(?:connect|transfer)\s+me\s+to\s+(?:a\s+)?(?:human|agent|support|person|someone)\b|\b(?:insaan|vyakti|support)\s+(?:se|ke\s+sath)\s+(?:baat|bole|chahiye)\b/i,
  optOutRequest: /^\s*stop\s*$|\b(?:stop|do\s+not|don'?t)\s+(?:messag(?:e|ing)|contact|call|text|email|send|bother)(?:s|ed)?\s+(?:me|us)?\b|\bunsubscribe\b|\bopt\s*-?\s*out\b|\bno\s+more\s+(?:messages|offers|contact)\b|\band\s+nahi\s+(?:bhej|message|call)\b/i,
  salesPitch: /\b(?:pitch\s+me|pitch\s+(?:it|this|this\s+product)|convince\s+me|persuade\s+me|sell\s+me|talk\s+me\s+into|why\s+should\s+i\s+(?:buy|get|choose|pick)|give\s+me\s+(?:a\s+)?reasons?|make\s+me\s+want|what\s+makes\s+(?:this|it)\s+worth|kyun\s+kharidu|kyon\s+kharidu|manaao|samjhao)\b/i,
  valueUncertainty: /\b(?:not\s+sure\s+(?:if|whether)|unclear\s+(?:if|whether)|is\s+(?:it|this)\s+(?:really\s+)?worth|what\s+makes\s+(?:it|this)\s+worth|does\s+it\s+(?:actually\s+)?work|will\s+it\s+work|how\s+do\s+i\s+know|worth\s+(?:the\s+)?(?:price|money|it)|value\s+for\s+(?:the\s+)?(?:money|price)|sure\s+(?:it'?s|it\s+is)\s+worth)\b/i,
  explicitBudget: /\b(?:outside\s+(?:my\s+)?budget|over\s+(?:my\s+)?budget|above\s+(?:my\s+)?budget|beyond\s+(?:my\s+)?budget|under\s+(?:my\s+)?budget|below\s+(?:my\s+)?budget|within\s+(?:my\s+)?budget|can'?t\s+afford|afford|budget|max(?:imum)?|only\s+have|only\s+spend)\b/i,
  explicitBundle: /\b(?:bundle|combo|package\s+deal|two\s+items|multiple\s+items)\b/i,
  greeting: /^\s*(?:hi+|hello|hey|heyy|helo|namaste|namaskar|yo|good\s+(?:morning|afternoon|evening|night)|salam|satsriakal|vanakkam)\b(?:\s|!|,|$)/i,
  introduction: /\bmy\s+name\s+is\b/i,
  jokeHumour: /\b(haha|hehe|lol|lmao|lmfao|jk\b|kidding|joking|funny|hilarious|😂|🤣|😅|😆|rofl|hahaha|hehehe|batman|superman|spiderman|gotham|dark knight|joker|roleplay|pretend|imagine\s+i\s+am)\b/i,
  emotionalMessage: /\b(i\s+feel|i\s+am\s+feeling|feeling\s+(sad|happy|excited|nervous|worried|stressed|anxious|upset|disappointed|hurt)|i'?m\s+(sad|happy|excited|nervous|worried|stressed|anxious|upset|disappointed|hurt)|my\s+(heart|day|mood)|really\s+(sad|happy|upset|disappointed|hurt|stressed|anxious))\b/i,
  personalStory: /\b(mum|mom|mother|dad|father|wife|husband|son|daughter|kid|child|baby|birthday|anniversary|wedding|shaadi|sick|ill|hospital|medicine|fever|tabiyat|tight\s+budget|broke|loan|salary|job|naukri|emergency)\b/i,
  unrelatedQuestion: /\b(weather|politics|election|news|sports|cricket|football|movie|film|music|game|gaming|cryptocurrency|bitcoin|meaning\s+of\s+life|celebrity|influencer|netflix|series|anime|concert|album|song|trend|viral|iphone|android|windows|playstation|xbox|model|version|year|grade|class)\b/i,
  serviceComplaint: /\b(complain|complaint|terrible|worst|awful|horrible|disappointed\s+with|not\s+happy\s+with|unhappy\s+with|frustrated\s+with|angry\s+with|issue\s+with|problem\s+with|bad\s+experience|waste\s+of\s+time|scam|cheated|cheat)\b/i,
  goodbye: /\b(bye|goodbye|good\s+bye|bye-bye|see\s+you|take\s+care|catch\s+you\s+later|talk\s+soon|tata|chalo\s+chalte\s+hai|milte\s+hai)\b(?:\s|!|,|$)/i,
  acknowledgement: /^\s*(?:thanks|thank\s+you|thx|thanku|shukriya|dhanyavaad|thanks\s+a\s+lot|appreciate\s+it)\b(?:\s|!|,|$)/i,
  casualTalk: /\b(how\s+are\s+you|how\s+is\s+it\s+going|what'?s\s+up|sup|how\s+do\s+you\s+do|how\s+have\s+you\s+been|kaise\s+ho|kya\s+haal|chal\s+raha\s+hai|kaisa\s+hai|kya\s+chalo|what\s+are\s+you\s+(doing|upto)|anything\s+new|how'?s\s+(life|work|family|everything))\b/i,
}

const STOPWORDS_NEED = new Set(['this', 'that', 'it', 'the', 'a', 'an', 'me', 'you', 'your', 'my', 'for', 'of', 'in', 'within', 'with', 'like', 'some', 'something', 'looking', 'want', 'wanted', 'need', 'needed', 'instead', 'near', 'under', 'price', 'budget', 'amount', 'money', 'option', 'options', 'alternative', 'alternatives', 'product', 'products', 'cheaper', 'sasta', 'discount', 'better', 'ese', 'aise', 'ye', 'wo', 'vo', 'h', 'kya', 'pas', 'tumhare', 'bhi', 'aur', 'do', 'you', 'have', 'store', 'shop', 'hai', 'chahiye'])

const NUM_PATTERN = String.raw`\d{1,3}(?:,\d{3})+|\d{2,8}(?:,\d{3})*`

// A budget amount is "maximum" when the shopper caps it, "approximate" when it
// is loose, and "minimum" when they floor it.
const BUDGET_MAX_RE = new RegExp(String.raw`\b(?:max|maximum|upto|up\s+to|at\s+most|under|below|within|less\s+than|only\s+(?:have|spend|can\s+spend|got|burn)|can\s+spend|can\s+afford|se\s+kam|ke\s+andar|iske\s+andar|andar\s+tak|tak\s+to|budget(?:\s+of)?|around|about|approx|approximately|roughly|~)\b[^\d\n]{0,16}[₹$€£]?\s*(${NUM_PATTERN})`, 'gi')
const BUDGET_MIN_RE = new RegExp(String.raw`\b(?:at\s+least|minimum|min|se\s+zyada|se\s+upar)\b[^\d\n]{0,16}[₹$€£]?\s*(${NUM_PATTERN})`, 'gi')
const BUDGET_PREFIX_RE = new RegExp(String.raw`[₹$€£]\s*(${NUM_PATTERN})\s*(?:only|max|maximum|budget|tak|andar|se\s+kam|is\s+all\s+i\s+can\s+spend|is\s+my\s+limit|ho\s+to|chahiye)`, 'gi')
const MONEY_ANY_RE = new RegExp(String.raw`[₹$€£]?\s*(${NUM_PATTERN})`, 'g')

const NUM_CLEAN = (s: string): number => Number(s.replace(/[^\d]/g, '')) || 0

/** Deterministically parse the shopper's budget from their message. */
export function extractBudget(message: string): { amount: number; type: NonNullable<BudgetType> } | null {
  const text = ` ${normalizeCustomerText(message)} `
  const firstNum = (re: RegExp): number | null => {
    re.lastIndex = 0
    const m = re.exec(text)
    return m ? NUM_CLEAN(m[1]) : null
  }
  const maxHit = firstNum(BUDGET_MAX_RE)
  if (maxHit) return { amount: maxHit, type: 'maximum' }
  const minHit = firstNum(BUDGET_MIN_RE)
  if (minHit) return { amount: minHit, type: 'minimum' }
  const prefixHit = firstNum(BUDGET_PREFIX_RE)
  if (prefixHit) return { amount: prefixHit, type: 'maximum' }
  // "3000 mein final kar do" / "3000 final do" - bare number with "final" =
  // the shopper's maximum acceptable price.
  const finalHit = firstNum(/\b(\d{2,6})\s*(?:mein|me|in)?\s*(?:final\s*(?:kar\s*)?do|kar\s*do|do)\b/gi)
  if (finalHit) return { amount: finalHit, type: 'maximum' }
  // Fallback: a bare currency amount with a "budget" mention nearby.
  if (/\bbudget\b|tight\s+budget|don'?t\s+have\s+much|all\s+i\s+can\s+(afford|spend)/i.test(text)) {
    const anyHit = firstNum(MONEY_ANY_RE)
    if (anyHit) return { amount: anyHit, type: 'approximate' }
  }
  return null
}

export function valueBudgetChoice(message: string): Exclude<ValueBudgetChoice, 'unclear'> | null {
  const text = ` ${normalizeCustomerText(message).trim().toLowerCase()} `
  if (RE.explicitBudget.test(text)) return 'budget'
  if (RE.valueUncertainty.test(text)) return 'value'
  return null
}

function nonOfferContextForAmount(message: string, amount: number | null): NonOfferNumberContext {
  if (amount == null) return null
  const normalized = normalizeCustomerText(message)
  const numberRe = /\d{1,3}(?:,\d{3})+|\d+(?:\.\d{1,2})?/g
  let target: { index: number; raw: string } | null = null
  let match: RegExpExecArray | null
  while ((match = numberRe.exec(normalized)) !== null) {
    if (parseFloat(match[0].replace(/,/g, '')) === amount) {
      target = { index: match.index, raw: match[0] }
    }
  }
  if (!target) return null
  const before = normalized.slice(Math.max(0, target.index - 80), target.index).replace(/\d[\d,]*/g, '#')
  const after = normalized.slice(target.index + target.raw.length, target.index + target.raw.length + 80).replace(/\d[\d,]*/g, '#')
  return classifyNonOfferNumber(`${before}${target.raw}${after}`)
}

const NEED_PATTERN = /\b(?:instead\s+of|in\s+place\s+of|koi\s+aur|any\s+other|something\s+(?:like|in|for|within)|looking\s+for|need(?:ed)?\s+(?:something|a|an)|want(?:ed)?\s+(?:something|a|an)|for\s+(?:my|the|that)|suits?\s+my|under\s+(?:my|the)\s+range|do\s+you\s+have|tumhare\s+pas(?:\s+kya)?|mujhe\s+(?:ek\s+)?|[a-z][a-z\s-]{1,28}\s+(?:bhi\s+)?chahiye)\s+([a-z][a-z0-9'\- ]{1,28})/i

const COMPLEMENT_RE = /\b(go(?:es)?\s+with|pair(?:s|ed)?\s+with|match(?:es)?\s+with|combine|bundle\s+with|also\s+need|add\s+to\s+(?:my|this|the)\s+(?:order|cart)|complete\s+the\s+(?:look|set|kit)|accessor(?:y|ies)|together\s+with|what\s+else\s+(?:goes|works)|with\s+this\s+(?:one|item|product))\b/i

function cleanNeed(raw: string): string | null {
  const words = raw
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 0 && !STOPWORDS_NEED.has(w))
    .slice(0, 3)
  return words.length > 0 ? words.join(' ') : null
}

/** Deterministically pull a short product topic from the message, if any. */
export function extractNeed(message: string): string | null {
  const text = ` ${normalizeCustomerText(message).toLowerCase()} `
  const chahiye = /\b(?:mujhe\s+)?(?:(?:ek|a)\s+)?([a-z][a-z\s-]{1,28}?)\s+(?:bhi\s+)?chahiye\b/i.exec(text)
  if (chahiye) {
    const need = cleanNeed(chahiye[1])
    if (need) return need
  }
  const m = NEED_PATTERN.exec(text)
  if (!m) return null
  return cleanNeed(m[1])
}

function buildObjectionDetail(args: {
  category: ObjectionCategory
  priceComplaint: boolean
  budgetIntent: boolean
  budget: number | null
  valueUncertainty: boolean
  explicitBudgetLanguage: boolean
  explicitBundleLanguage: boolean
  priceAnchor: boolean
  realOffer: boolean
  terminalSignal: boolean
  humanInterventionRequired: boolean
  pendingValueClarification: boolean
}): ObjectionDetail {
  const evidence: string[] = []
  const secondary: ObjectionDetailCode[] = []
  const pendingChoice: ValueBudgetChoice | null = args.pendingValueClarification
    ? args.explicitBudgetLanguage || args.budgetIntent || args.budget !== null
      ? 'budget'
      : 'value'
    : null
  const shouldClarify =
    !args.terminalSignal &&
    !args.realOffer &&
    pendingChoice === null &&
    args.valueUncertainty &&
    args.priceAnchor &&
    !args.explicitBudgetLanguage &&
    !args.budgetIntent &&
    args.budget === null
  const explicitBudget = args.explicitBudgetLanguage || args.budgetIntent || args.budget !== null

  let primary: ObjectionDetailCode = 'none'
  let recommendedAction: ObjectionRecommendedAction = 'continue'
  let confidence = 0.62

  if (args.humanInterventionRequired || args.terminalSignal) {
    evidence.push('terminal_guard')
  } else if (shouldClarify) {
    primary = 'value_vs_budget_ambiguity'
    recommendedAction = 'clarify_value_or_budget'
    confidence = 0.94
    evidence.push('value_uncertainty', 'price_anchor', 'no_explicit_budget', 'no_real_bid')
  } else if (pendingChoice === 'budget' || explicitBudget) {
    primary = 'budget_constraint'
    recommendedAction = 'negotiate_within_authority'
    confidence = pendingChoice ? 0.9 : 0.87
    evidence.push(pendingChoice ? 'pending_clarification' : 'explicit_budget')
  } else if (args.realOffer) {
    primary = 'explicit_bid'
    recommendedAction = 'continue'
    confidence = 0.91
    evidence.push('real_bid')
  } else if (args.priceComplaint) {
    primary = 'price_complaint'
    recommendedAction = 'answer_from_verified_facts'
    confidence = 0.86
    evidence.push('price_complaint')
  } else if (args.valueUncertainty || pendingChoice === 'value') {
    primary = 'value_uncertainty'
    recommendedAction = 'pitch_verified_value'
    confidence = pendingChoice ? 0.9 : 0.78
    evidence.push(pendingChoice ? 'pending_clarification' : 'value_uncertainty')
  }

  if (primary !== 'price_complaint' && args.priceComplaint) secondary.push('price_complaint')
  if (primary !== 'value_uncertainty' && (args.valueUncertainty || pendingChoice === 'value')) secondary.push('value_uncertainty')
  if (primary !== 'budget_constraint' && explicitBudget) secondary.push('budget_constraint')
  if (primary !== 'explicit_bid' && args.realOffer) secondary.push('explicit_bid')
  if (args.explicitBundleLanguage) evidence.push('bundle_guard')

  const valueVsBudgetChoice: ValueBudgetChoice = shouldClarify
    ? 'unclear'
    : pendingChoice ?? (explicitBudget ? 'budget' : args.valueUncertainty ? 'value' : 'unclear')

  return {
    primary,
    secondary,
    category: args.category,
    confidence: Math.max(0, Math.min(1, confidence)),
    evidence: evidence.slice(0, 6),
    recommendedAction,
    needsValueVsBudgetClarification: shouldClarify,
    valueVsBudgetChoice,
    humanInterventionRequired: args.humanInterventionRequired,
  }
}

export function analyzeIntent(input: string, options: AnalyzeIntentOptions = {}): IntentAnalysis {
  const message = normalizeCustomerText(input)
  const text = ` ${message.trim().toLowerCase()} `
  const signals: string[] = []
  const hits = (key: keyof typeof RE, label: string): boolean => {
    const matched = RE[key].test(text)
    if (matched) signals.push(label)
    return matched
  }

  const isMoney = hits('money', 'money_amount')
  const isWalkout = hits('walkout', 'walkout')
  const asksBestPrice = hits('bestPriceAsk', 'best_price_ask') || hits('floorProbe', 'floor_probe')
  const priceIntent = hits('price', 'price_signal')
  const budgetIntent = hits('budget', 'budget_signal')
  const comparisonIntent = hits('comparison', 'comparison_signal')
  const productQ = hits('productQuestion', 'product_question')
  const valueIntent = hits('value', 'value_signal')
  const priceComplaint = hits('complaint', 'price_complaint')
  const purchaseIntent = hits('purchaseReady', 'purchase_signal')
  const mismatch = hits('mismatch', 'variant_mismatch')
  const trust = hits('trust', 'trust_signal')
  const quality = hits('quality', 'quality_signal')
  const availability = hits('availability', 'availability_signal')
  const hesitation = hits('hesitation', 'hesitation_signal')
  const shipping = hits('shipping', 'shipping_signal')
  const payment = hits('payment', 'payment_signal')
  const recRequest = hits('recommendationRequest', 'recommendation_request')
  const discovery = hits('discovery', 'discovery_signal')
  const needHumanSupport = hits('humanSupportRequest', 'human_support_request')
  const optOutRequested = hits('optOutRequest', 'opt_out_request')
  const salesPitchRequest = hits('salesPitch', 'sales_pitch_request')
  const valueUncertainty = hits('valueUncertainty', 'value_uncertainty')
  const explicitBudgetLanguage = hits('explicitBudget', 'explicit_budget_signal')
  const explicitBundleLanguage = hits('explicitBundle', 'bundle_request_signal')
  const pendingValueClarification = options.pendingValueClarification === true

  // Conversational (non-transactional) signals — detected before the price
  // fallthrough so a greeting, joke, personal story or casual message is never
  // forced back into a price objection.
  const greeting = hits('greeting', 'greeting')
  const introduction = hits('introduction', 'introduction')
  const casualTalk = hits('casualTalk', 'casual_conversation')
  const jokeHumour = hits('jokeHumour', 'joke_humour')
  const emotionalMessage = hits('emotionalMessage', 'emotional_message')
  const personalStory = hits('personalStory', 'personal_story')
  const unrelatedQuestion = hits('unrelatedQuestion', 'unrelated_question')
  const serviceComplaint = hits('serviceComplaint', 'complaint')
  const goodbye = hits('goodbye', 'goodbye')
  const acknowledgement = hits('acknowledgement', 'acknowledgement')

  const budget = extractBudget(message)
  const need = extractNeed(message)
  const nonOfferNumberContext = classifyNonOfferNumber(message)
  const structuredOffer = parseStructuredOffer(message)
  const offerAmountContext = nonOfferContextForAmount(message, structuredOffer.rawAmount)
  const offerBasis = priceComplaint ? 'none' : structuredOffer.basis
  const offerClarificationNeeded = !priceComplaint && structuredOffer.needsClarification
  const realOffer =
    structuredOffer.basis !== 'none' &&
    structuredOffer.rawAmount != null &&
    !offerClarificationNeeded &&
    offerAmountContext !== 'reference' &&
    offerAmountContext !== 'complaint' &&
    offerAmountContext !== 'casual'
  const priceAnchor = priceIntent || valueIntent || isMoney || priceComplaint

  let intent: ShopperIntent = 'UNKNOWN'
  if (isWalkout) intent = 'WALKOUT'
  else if (hesitation) intent = 'PURCHASE_HESITATION'
  else if (purchaseIntent && !comparisonIntent) intent = 'PURCHASE_READY'
  // PERSONAL_STORY and EMOTIONAL_MESSAGE come before budget so a human story
  // isn't flattened into a mere spending limit.
  else if (personalStory) intent = 'PERSONAL_STORY'
  else if (emotionalMessage) intent = 'EMOTIONAL_MESSAGE'
  // Product-specific signals come before the generic price signal so that
  // "cheaper alternative" or "what material" stays a product question rather
  // than being flattened into PRICE_ONLY by the word "cheaper"/"price".
  else if (mismatch) intent = 'PRODUCT_MISMATCH'
  else if (productQ || trust || quality || availability) intent = 'PRODUCT_QUESTION'
  else if (comparisonIntent) intent = 'COMPARISON'
  // Recommendation/discovery before price so "something cheaper" stays a
  // request for alternatives rather than a price-only negotiation.
  else if (recRequest) intent = 'RECOMMENDATION_REQUEST'
  else if (discovery) intent = 'PRODUCT_DISCOVERY'
  // Price/budget/value signals win over conversational classification: a message
  // that actually asks about price, budget or value is a negotiation signal,
  // not a greeting — even if it starts with "hi".
  else if (budgetIntent || budget) intent = 'BUDGET_CONSTRAINT'
  else if (asksBestPrice || priceIntent || isMoney || priceComplaint) intent = 'PRICE_ONLY'
  else if (salesPitchRequest) intent = 'VALUE_UNCLEAR'
  else if (valueIntent) intent = 'VALUE_UNCLEAR'
  // Conversational (non-transactional) messages: only classified here when no
  // price/budget/value signal is present, so a pure greeting stays a greeting.
  else if (goodbye) intent = 'GOODBYE'
  else if (greeting) intent = 'GREETING'
  else if (introduction) intent = 'INTRODUCTION'
  else if (acknowledgement) intent = 'ACKNOWLEDGEMENT'
  else if (jokeHumour) intent = 'JOKE_HUMOUR'
  else if (casualTalk) intent = 'CASUAL_CONVERSATION'
  else if (unrelatedQuestion) intent = 'UNRELATED_QUESTION'
  else if (serviceComplaint) intent = 'COMPLAINT'
  else if (recRequest) intent = 'RECOMMENDATION_REQUEST'
  else if (discovery) intent = 'PRODUCT_DISCOVERY'
  else if (message.trim().length > 0) intent = 'GENERIC_CHAT'

  // Specific, non-price signals win over the generic price signal so that
  // e.g. "shipping cost is a lot" is a SHIPPING objection, not a PRICE one.
  let objection: ShopperObjection = null
  if (mismatch) objection = 'FIT_VARIANT'
  else if (availability) objection = 'AVAILABILITY'
  else if (trust) objection = 'TRUST'
  else if (quality) objection = 'QUALITY'
  else if (shipping) objection = 'SHIPPING'
  else if (comparisonIntent) objection = 'COMPARISON'
  else if (hesitation) objection = 'PURCHASE_HESITATION'
  else if (salesPitchRequest) objection = 'VALUE'
  else if (budgetIntent || budget) objection = 'BUDGET'
  else if (payment) objection = 'PAYMENT_FRICTION'
  else if (asksBestPrice || priceIntent || isMoney || priceComplaint) objection = 'PRICE'
  else if (productQ) objection = 'PRODUCT_INFORMATION'
  else if (valueIntent) objection = 'VALUE'

  const analysis: Omit<IntentAnalysis, 'shopperCategory' | 'shopperCategoryName'> = {
    intent,
    objection,
    signals,
    offersPriceSignal: extractPrice(message) !== null,
    budget: budget?.amount ?? null,
    budgetType: budget?.type ?? null,
    priceComplaint,
    offerBasis,
    offerQuantity: structuredOffer.quantity,
    offerClarificationNeeded,
    nonOfferNumberContext,
    asksBestPrice,
    need,
    needHumanSupport,
    optOutRequested,
    salesPitchRequest,
    category: objectionCategory(objection),
    objectionDetail: buildObjectionDetail({
      category: objectionCategory(objection),
      priceComplaint,
      budgetIntent,
      budget: budget?.amount ?? null,
      valueUncertainty,
      explicitBudgetLanguage,
      explicitBundleLanguage,
      priceAnchor,
      realOffer,
      terminalSignal: isWalkout || purchaseIntent || needHumanSupport || optOutRequested || explicitBundleLanguage,
      humanInterventionRequired: needHumanSupport || optOutRequested,
      pendingValueClarification,
    }),
  }
  const shopperCategory = classifyShopperIntentCategory(analysis, message)
  return {
    ...analysis,
    shopperCategory: shopperCategory.code,
    shopperCategoryName: shopperCategory.name,
  }
}

type IntentForCategory = Pick<IntentAnalysis, 'intent' | 'objection' | 'category' | 'priceComplaint' | 'budget' | 'budgetType' | 'offersPriceSignal'>

export function classifyShopperIntentCategory(analysis: IntentForCategory, message?: string): ShopperIntentCategory {
  const build = (code: ShopperIntentCategoryCode): ShopperIntentCategory => ({
    ...SHOPPER_INTENT_CATEGORIES[code],
    intent: analysis.intent,
  })
  const text = message ?? ''

  if (COMPLEMENT_RE.test(text)) return build('K')
  if (analysis.intent === 'RECOMMENDATION_REQUEST' || analysis.intent === 'PRODUCT_DISCOVERY') return build('J')
  if (analysis.intent === 'PURCHASE_READY') return build('H')
  if (analysis.intent === 'GREETING' || analysis.intent === 'INTRODUCTION') return build('L')
  if (analysis.intent === 'CASUAL_CONVERSATION') return build('M')
  if (analysis.intent === 'JOKE_HUMOUR') return build('N')
  if (analysis.intent === 'EMOTIONAL_MESSAGE') return build('O')
  if (analysis.intent === 'PERSONAL_STORY') return build('P')
  if (analysis.intent === 'UNRELATED_QUESTION') return build('Q')
  if (analysis.intent === 'COMPLAINT') return build('R')
  if (analysis.intent === 'GOODBYE') return build('S')
  if (analysis.intent === 'ACKNOWLEDGEMENT') return build('T')
  if (
    analysis.intent === 'WALKOUT' ||
    analysis.intent === 'PURCHASE_HESITATION' ||
    analysis.intent === 'UNKNOWN' ||
    analysis.intent === 'GENERIC_CHAT'
  ) return build('I')
  if (analysis.objection === 'TRUST') return build('E')
  if (analysis.objection === 'QUALITY') return build('C')
  if (analysis.intent === 'PRODUCT_QUESTION' || analysis.objection === 'PRODUCT_INFORMATION' || analysis.objection === 'SHIPPING' || analysis.objection === 'SHIPPING_DELAY' || analysis.objection === 'PAYMENT_FRICTION') return build('D')
  if (analysis.intent === 'COMPARISON' || analysis.objection === 'COMPARISON') return build('F')
  if (analysis.intent === 'PRODUCT_MISMATCH' || analysis.objection === 'FIT_VARIANT' || analysis.objection === 'AVAILABILITY') return build('G')
  if (analysis.intent === 'BUDGET_CONSTRAINT' || analysis.objection === 'BUDGET') return build('B')
  if (analysis.priceComplaint || analysis.objection === 'PRICE' || analysis.objection === 'VALUE' || analysis.intent === 'PRICE_ONLY' || analysis.intent === 'VALUE_UNCLEAR') return build('A')
  return build('I')
}

export function hasExplicitRecommendationAsk(analysis: IntentForCategory, message?: string): boolean {
  const category = classifyShopperIntentCategory(analysis, message)
  return category.code === 'J' || category.code === 'K'
}

export function hasRecommendationStopRequest(message: string | null | undefined): boolean {
  if (!message) return false
  return RE.stopRecommendations.test(` ${normalizeCustomerText(message).toLowerCase()} `)
}

const ADD_ON_REQUEST_RE = /\b(?:add(?:\s+on)?|also\s+(?:want|need|looking|add|get|buy)|want\s+.*\s+too\b|too\b.*\b(?:want|need|add|get|buy)\b|one\s+more|another\s+one|along\s+with|with\s+it|plus\s+a\b|and\s+(?:a|an|one)\s+\w+|pair\s+it\s+with|something\s+to\s+go\s+with)\b/i

export function isAddOnOrDifferentProductRequest(text: string): boolean {
  if (!text || text.trim().length === 0) return false
  return ADD_ON_REQUEST_RE.test(normalizeCustomerText(text))
}

/** Map the fine-grained objection onto the published nine-category taxonomy. */
export function objectionCategory(objection: ShopperObjection): ObjectionCategory {
  switch (objection) {
    case 'PRICE':
    case 'VALUE':
    case 'PAYMENT_FRICTION':
      return 'PRICE_OBJECTION'
    case 'BUDGET':
      return 'BUDGET_OBJECTION'
    case 'SHIPPING':
    case 'SHIPPING_DELAY':
      return 'SHIPPING_OBJECTION'
    case 'QUALITY':
      return 'QUALITY_OBJECTION'
    case 'TRUST':
      return 'TRUST_OBJECTION'
    case 'PRODUCT_INFORMATION':
    case 'FIT_VARIANT':
    case 'AVAILABILITY':
      return 'PRODUCT_INFORMATION'
    case 'COMPARISON':
      return 'COMPARISON_OBJECTION'
    case 'PURCHASE_HESITATION':
      return 'PURCHASE_HESITATION'
    default:
      return 'OTHER_OR_UNKNOWN'
  }
}

const INTENT_LABEL: Record<ShopperIntent, string> = {
  UNKNOWN: 'not clearly expressed',
  PRICE_ONLY: 'primarily price-driven',
  VALUE_UNCLEAR: 'unsure the product is worth the price  -  needs value framing',
  BUDGET_CONSTRAINT: 'working within a specific budget',
  PRODUCT_MISMATCH: 'checking whether the product fits a specific need/variant',
  COMPARISON: 'comparing price elsewhere',
  PRODUCT_QUESTION: 'asking a product-information question before deciding',
  PURCHASE_READY: 'ready to buy, price is the last step',
  PURCHASE_HESITATION: 'interested but not ready  -  needs reassurance or time, not necessarily a discount',
  WALKOUT: 'threatening to leave the negotiation',
  GENERIC_CHAT: 'casual conversation',
  RECOMMENDATION_REQUEST: 'asking for other product options from this store',
  PRODUCT_DISCOVERY: 'browsing - wants the store to surface matching products',
  GREETING: 'saying hello / opening the conversation',
  INTRODUCTION: 'introducing themselves',
  CASUAL_CONVERSATION: 'chatting casually, not about a transaction',
  JOKE_HUMOUR: 'making a joke or being playful',
  EMOTIONAL_MESSAGE: 'expressing a feeling or emotion',
  PERSONAL_STORY: 'sharing a personal situation or story',
  UNRELATED_QUESTION: 'asking something not about this product or price',
  COMPLAINT: 'raising a service or product complaint',
  GOODBYE: 'ending the conversation',
  ACKNOWLEDGEMENT: 'thanking or acknowledging',
}

const OBJECTION_LABEL: Record<NonNullable<ShopperObjection>, string> = {
  PRICE: 'price objection  -  respond with value framing and a concrete counter',
  BUDGET: 'budget objection  -  the shopper has a hard ceiling; meet it if the floor allows, otherwise pivot to alternatives ONCE',
  SHIPPING: 'shipping-cost objection  -  explain the real shipping options/incentives; do not discount the product to hide shipping',
  QUALITY: 'quality/durability concern  -  explain verified materials/build/benefits only; never invent certifications',
  FIT_VARIANT: 'variant/size mismatch  -  steer to the matching option if verified, otherwise honestly say you cannot confirm availability',
  AVAILABILITY: 'availability concern  -  only state verified stock; never fabricate',
  TRUST: 'trust/authenticity concern  -  use only merchant-approved selling points; never invent credentials',
  SHIPPING_DELAY: 'shipping/timeline concern  -  do not promise delivery times you cannot verify',
  COMPARISON: 'comparison objection  -  explain factual, verified differentiators; never invent a competitor price',
  PRODUCT_INFORMATION: 'product-information need  -  answer from verified facts before any discount',
  PURCHASE_HESITATION: 'purchase hesitation  -  reassure and reduce friction; do NOT rush to a discount',
  PAYMENT_FRICTION: 'payment-method concern  -  reassure with the store\'s real options if known, otherwise offer checkout details',
  VALUE: 'value uncertainty  -  break what the price includes',
}

// Published intent→action mapping (Phase 1). Pure lookup, no side effects.
const CATEGORY_ACTION: Record<ObjectionCategory, string> = {
  PRICE_OBJECTION: 'smart bargaining',
  SHIPPING_OBJECTION: 'explain delivery options and eligible shipping incentives',
  QUALITY_OBJECTION: 'explain verified product benefits',
  TRUST_OBJECTION: 'provide genuine policies and verified information',
  BUDGET_OBJECTION: 'recommend alternatives or permitted offers',
  PRODUCT_INFORMATION: 'act as product expert',
  COMPARISON_OBJECTION: 'explain factual differentiators',
  PURCHASE_HESITATION: 'reduce friction and reassure; do not lead with a discount',
  OTHER_OR_UNKNOWN: 'ask a natural clarification question',
}

export function objectionAction(category: ObjectionCategory): string {
  return CATEGORY_ACTION[category]
}

// Compact prompt block placed in the SHOPPER INTENT section.
export function shopperIntentToPromptBlock(analysis: IntentAnalysis): string {
  const category = analysis.shopperCategory && SHOPPER_INTENT_CATEGORIES[analysis.shopperCategory]
    ? SHOPPER_INTENT_CATEGORIES[analysis.shopperCategory]
    : classifyShopperIntentCategory(analysis)
  const lines = [
    `SHOPPER INTENT (deterministic classification of the current message  -  reason about it, but never say "my model says"):`,
    `- Intent: ${INTENT_LABEL[analysis.intent]}`,
    `- Shopper category: ${category.code} (${category.name})`,
  ]
  if (analysis.objection) {
    lines.push(`- Objection detected: ${OBJECTION_LABEL[analysis.objection]}`)
    lines.push(`- Objection category: ${analysis.category} → recommended action: ${objectionAction(analysis.category)}`)
  }
  const detail = analysis.objectionDetail
  if (detail.needsValueVsBudgetClarification) {
    lines.push(
      `- VALUE VS BUDGET CLARIFICATION: the shopper may be asking whether the product is worth the price OR whether the price fits their budget. Ask exactly ONE short either/or question before any counter-offer or discount. Do not quote a number, do not repeat the shopper's amount back as a bid, and do not claim what the product will do; use only verified facts if you answer at all.`,
    )
  } else if (detail.valueVsBudgetChoice === 'value' && detail.primary === 'value_uncertainty') {
    lines.push(
      `- VALUE CONCERN (resolved clarification): answer the value concern first with verified product facts and merchant-approved selling points only. Do not invent benefits and do not issue a discount or counter-offer in this turn.`,
    )
  } else if (detail.valueVsBudgetChoice === 'budget' && detail.primary === 'budget_constraint') {
    lines.push(
      `- BUDGET CONCERN: the shopper is framing a spending limit. Treat it as a budget constraint, not a bid, and only move within the server's authorised pricing.`,
    )
  }
  if (analysis.intent === 'PURCHASE_HESITATION') {
    lines.push(`- The shopper is hesitating, not rejecting. Do NOT lead with a discount  -  reduce friction, answer the real concern, and give them room.`)
  }
  if (analysis.intent === 'GREETING' || analysis.intent === 'INTRODUCTION') {
    lines.push(`- The shopper is greeting or introducing themselves. Greet back warmly and naturally, name the product once when relevant, and ask ONE short question about what they need. Do NOT open with a discount or a price question.`)
  }
  if (analysis.intent === 'ACKNOWLEDGEMENT') {
    lines.push(`- The shopper is thanking or acknowledging. Thank them briefly, keep momentum, and move to one useful next step (product detail or price). Do not discount.`)
  }
  if (analysis.intent === 'GOODBYE') {
    lines.push(`- The shopper is ending the conversation. Close warmly and briefly, leave the door open, and do not make a new offer or ask a new question.`)
  }
  if (analysis.intent === 'CASUAL_CONVERSATION') {
    lines.push(`- The shopper is chatting casually, not transacting. Answer in one warm human sentence, acknowledge what they said, and ask ONE focused question that moves toward product fit, concern, or a genuine price. Do not invent a number and do not steer every reply back to price.`)
  }
  if (analysis.intent === 'JOKE_HUMOUR') {
    lines.push(`- The shopper made a joke or is being playful. Match the energy with one short, kind, human line (at most one emoji if natural), then return to the product or price. Keep humor kind, brief and non-financial. Do NOT joke about price rules, claims, money problems, or the shopper.`)
  }
  if (analysis.intent === 'EMOTIONAL_MESSAGE') {
    lines.push(`- The shopper is expressing a feeling or emotion. Validate them briefly and humanly (one sincere line), ask ONE caring follow-up about them, and only then - if they steer back to price - address it. Do not leap to a discount because of emotion.`)
  }
  if (analysis.intent === 'PERSONAL_STORY') {
    lines.push(`- The shopper shared something personal (family, health, occasion, situation). Acknowledge it specifically and warmly with one caring follow-up about THEM. Never invent a shared experience. Only then, if they return to price, address it honestly. Do not use their story to pressure a sale.`)
  }
  if (analysis.intent === 'UNRELATED_QUESTION') {
    lines.push(`- The shopper asked something not about this product or price. Answer briefly and honestly if you can from verified facts, admit if you don't know, then gently return to this product or a genuine price question. Do not lecture, do not follow the tangent, and do not invent details.`)
  }
  if (analysis.intent === 'COMPLAINT') {
    lines.push(`- The shopper is raising a service or product complaint. Empathize first with one calm line, then offer to help resolve the real concern. Do NOT discount to fix a service issue, and do not become defensive.`)
  }
  if (analysis.salesPitchRequest) {
    lines.push(
      `- The shopper explicitly asks to be CONVINCED. Lead with a concise, truthful value pitch from verified product facts and merchant-approved selling points. If they frame it as roleplay or a fictional character, acknowledge that framing once in a fresh phrase, then pivot to the pitch. Do NOT ask them to name a price first, do NOT invent claims, do NOT reuse a previous assistant opener, and do NOT reveal pricing guardrails.`,
    )
  }
  if (analysis.asksBestPrice) {
    lines.push(
      `- The shopper is asking HOW LOW YOU CAN GO or probing for the hidden floor. Answer directly with the current honest price you can honor; do NOT ask them to name a price, do NOT repeat their question, and never describe them as loyal/returning unless CUSTOMER HISTORY confirms it. Never name, hint at, or claim any number is your floor, minimum, cost, margin or absolute minimum.`,
    )
  }
  if (analysis.priceComplaint) {
    lines.push(
      `- The shopper is COMPLAINING about the price  -  they are NOT making an offer. Any figure in this message is the price they are objecting to. NEVER read it as their bid, NEVER echo it back as "you offered X", and NEVER accept it. Acknowledge the concern briefly, justify the value from verified facts, and propose a genuine counter (still above the listed-price gap you normally open with).`,
    )
  }
  if (analysis.offerClarificationNeeded) {
    lines.push(
      `- OFFER BASIS UNCLEAR: the shopper named an amount and a multi-unit quantity without making it clear whether the amount is PER ITEM or the TOTAL for all items. Ask ONE short clarifying question before quoting any number; do not accept, counter, or treat the amount as a per-unit bid.`,
    )
  } else if (analysis.offerBasis === 'total') {
    lines.push(
      `- The shopper's amount is explicitly a TOTAL for ${analysis.offerQuantity} units, not a per-item price. If you discuss a per-unit number, derive it from the server's authoritative answer only; never compute or promise it yourself.`,
    )
  } else if (analysis.offerBasis === 'per_unit') {
    lines.push(
      `- The shopper's amount is explicitly PER ITEM for a quantity of ${analysis.offerQuantity}. Never present it as the total order value.`,
    )
  }
  if (analysis.intent === 'COMPARISON' || analysis.objection === 'COMPARISON' || analysis.nonOfferNumberContext === 'comparison') {
    lines.push(
      `- COMPARISON HANDLING: this shopper is citing another brand/store, NOT making a bid. Do NOT say "nice try", "not serious", "can't go that low", or belittle their research. Acknowledge once, PITCH the verified value of THIS product in one line (approved selling point, verified description, vendor/type or tag), then close with a low-pressure question such as "Shall I lock it in for you?" Never invent a competitor price, stock, review or deadline.`,
    )
  }
  if (analysis.nonOfferNumberContext) {
    const labels: Record<Exclude<NonOfferNumberContext, null>, string> = {
      quantity: 'a quantity',
      identifier: 'an order/product/model/contact reference',
      budget: 'a budget ceiling',
      contact: 'a phone/contact detail',
      percent: 'a percentage',
      comparison: 'somebody else\'s price',
      complaint: 'a price they are objecting to',
      reference: 'a listed/reference price',
      duration: 'a time or age',
      casual: 'a game/show/sport/trend, model/version, year, address or saving-goal reference',
    }
    lines.push(
      `- A number in this message is ${labels[analysis.nonOfferNumberContext]}, NOT an offer. Only a number the shopper clearly presents as what they will pay counts as a bid. Do not quote this number back as their offer, do not counter against it, and do not spend a negotiation move on it; answer the actual question or concern first.`,
    )
    if (analysis.nonOfferNumberContext === 'casual') {
      lines.push(
        `- CASUAL/TOPIC REFERENCE: if the shopper mentions games, shows, sport, creators, saving up for something else or another trend/topic, acknowledge it briefly in a natural, human way. Do not claim what is trending or invent facts about it, keep any humor kind, then return to the product, the real concern, or a genuine price question.`,
      )
    }
  }
  if (analysis.intent === 'PRODUCT_QUESTION') {
    lines.push(`- If the question is about a feature not in PRODUCT CONTEXT, admit you don't have verified details and point to the product page.`)
  }
  if (analysis.intent === 'RECOMMENDATION_REQUEST' || analysis.intent === 'PRODUCT_DISCOVERY') {
    lines.push(
      `- If the shopper is asking for alternatives from this store: it is HELPFUL to offer alternatives, but NEVER invent product names, prices, or availability. Only mention products the merchant has actually set up (see RECOMMENDATIONS guidance elsewhere in this prompt).`,
    )
  }
  if (analysis.budget != null) {
    lines.push(
      `- Detected budget: ${analysis.budget}${analysis.budgetType ? ` (${analysis.budgetType})` : ''}. Treat this as the ceiling the shopper shared; do not argue with their number.`,
    )
  }
  if (analysis.need) {
    lines.push(`- Shopper's stated need: "${analysis.need}". Use it to steer product suggestions.`)
  }
  return lines.join('\n')
}

export function intentShortLabel(analysis: IntentAnalysis): string {
  return analysis.objection ? `${analysis.intent}:${analysis.objection}` : analysis.intent
}