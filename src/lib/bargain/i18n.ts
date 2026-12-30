/**
 * Client-safe localization + currency helpers for the bargain surfaces.
 * Pure data — safe to import from both server routes and client widgets
 * (no openai/prisma imports in here).
 */

export const CURRENCY_SYMBOLS: Record<string, string> = {
  USD: '$', EUR: '€', GBP: '£', INR: '₹', AED: 'AED ', AUD: 'A$',
  CAD: 'C$', SGD: 'S$', JPY: '¥', PKR: 'Rs ', BDT: '৳',
}

export function currencySymbolFor(currency: string | undefined | null): string {
  if (!currency) return '₹'
  const sym = CURRENCY_SYMBOLS[currency.toUpperCase()]
  return sym ?? `${currency} `
}

export function formatMoney(
  amount: number,
  currency?: string | undefined | null,
  country?: string | undefined | null,
): string {
  const safeAmount = Number.isFinite(amount) ? amount : 0
  const code = (currency || 'INR').toUpperCase()
  const digits = code === 'JPY' ? 0 : 2
  // Use country-aware locale when available, fallback to existing defaults
  const locale = country
    ? (() => {
        try {
          return new Intl.NumberFormat(code === 'INR' ? 'en-IN' : 'en-US', {
            style: 'currency',
            currency: code,
          }).resolvedOptions().locale
        } catch {
          return code === 'INR' ? 'en-IN' : 'en-US'
        }
      })()
    : code === 'INR' ? 'en-IN' : 'en-US'
  const formatted = safeAmount.toLocaleString(locale, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })
  return `${currencySymbolFor(code)}${formatted}`
}

/**
 * Format money using the country utility for full locale support.
 * Server-side only (imports from @/lib/country).
 */
export function formatMoneyLocalized(
  amount: number,
  currency: string,
  country?: string | null,
): string {
  const { resolveLocale } = require('@/lib/country')
  const locale = resolveLocale(country || undefined)
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency,
    }).format(amount)
  } catch {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency,
    }).format(amount)
  }
}

/**
 * Validates that a bargain price is consistent with the expected currency.
 * Ensures no automatic currency conversion can bypass merchant floors.
 * Returns { valid, reason }.
 */
export function validateBargainCurrency(
  price: number,
  priceCurrency: string,
  expectedCurrency: string,
): { valid: boolean; reason?: string } {
  if (!Number.isFinite(price) || price < 0) {
    return { valid: false, reason: 'Invalid price' }
  }
  if (priceCurrency.toUpperCase() !== expectedCurrency.toUpperCase()) {
    return {
      valid: false,
      reason: `Currency mismatch: price is ${priceCurrency}, expected ${expectedCurrency}`,
    }
  }
  return { valid: true }
}

/**
 * Supported ISO 4217 currency codes for CartGain.
 */
export const SUPPORTED_CURRENCIES = ['INR', 'USD', 'GBP', 'EUR', 'AED', 'CAD', 'AUD', 'SGD', 'JPY']

export function isSupportedCurrency(currency: string): boolean {
  return SUPPORTED_CURRENCIES.includes(currency.toUpperCase())
}

/**
 * The languages we actually localize chrome/terminal microcopy into.
 * Hinglish = Latin-script Hindi. Missing from this table (kn/ml/or) falls
 * back to English; the AI conversation itself still auto-mirrors every
 * language via the engine's language guidance.
 */
export const I18N_LANGS = ['en', 'hinglish', 'hi', 'ta', 'te', 'bn', 'mr', 'gu', 'pa'] as const
export type UiLang = (typeof I18N_LANGS)[number]

export type UiKey =
  | 'farewell_friendly'
  | 'farewell_strict'
  | 'farewell_playful'
  | 'attempts_exhausted'
  | 'terminal_accepted'
  | 'terminal_rejected'
  | 'terminal_expired'
  | 'terminal_abandoned'
  | 'opt_out'
  | 'human_support'
  | 'negotiate'
  | 'dealTitle'
  | 'skip'
  | 'aiPowered'
  | 'attemptsLeft'
  | 'connecting'
  | 'assistant'
  | 'notice'
  | 'offered'
  | 'typeOffer'
  | 'typeMessage'
  | 'askProduct'
  | 'online'
  | 'sessionEnded'
  | 'acceptDeal'
  | 'dealComplete'
  | 'youSaved'
  | 'newPrice'
  | 'copy'
  | 'codeApply'
  | 'bestOffer'
  | 'bestOfferPrompt'
  | 'walkout'
  | 'walkoutPrompt'
  | 'whatIncluded'
  | 'whatIncludedPrompt'
  | 'optOutMsg'
  | 'triggerLabel'
  | 'triggerSub'
  | 'saveNow'
  | 'discountHint'
  | 'welcomeBack'
  | 'greatDeal'
  | 'dealWarmClose'
  | 'dealRejected'
  | 'tabChat'
  | 'tabDeal'
  | 'offersRemaining'
  | 'expiresIn'
  | 'sendOffer'
  | 'send'
  | 'addToCart'
  | 'alternativesTitle'
  | 'viewProduct'
  | 'overBudget'
  | 'onSale'
  | 'alternativesPrompt'
  | 'offerEnded'
  | 'checking'
  | 'tryAgain'
  | 'bundle_redirect'
  | 'bundle_coupon_redirect'
  | 'catalog_options_found'
  | 'catalog_exact_match'
  | 'catalog_no_match'
  | 'catalog_addons'
  | 'addOnsTitle'
  | 'clarify_offer_basis'
  | 'value_budget_clarification'
  | 'value_clarification_value_reply'
  | 'value_clarification_no_fact'
  | 'bargainTitle'
  | 'makeOffer'
  | 'makeOfferSub'
  | 'youOffered'
  | 'counterOffer'
  | 'finalOffer'
  | 'acceptOffer'
  | 'yourFinalPrice'
  | 'startNew'
  | 'checkOfferError'
  | 'expiredSession'
  | 'negotiationEnded'
  | 'privateNote'
  | 'minimise'
  | 'roundOf'
  | 'lastRound'
  | 'priceProgress'
  | 'bestSoFar'
  | 'railLabel'
  | 'priceHeld'
  | 'shopkeeperOnline'
  | 'shippingCost'
  | 'orderTotal'
  | 'freeShipping'
  | 'listedItemPrice'
  | 'agreedPrice'
  | 'shippingSetByStore'
  | 'itemPlusShipping'
  | 'beforeTaxNote'
  | 'onlinePaymentBenefit'
  | 'onlinePaymentSaving'
  | 'dealAgreed'
  | 'dealClosed'
  | 'dealAtGlance'
  | 'yourNegotiation'
  | 'todaysGoal'
  | 'goalCloses'
  | 'thisStoreRuns'
  | 'jumpToLatest'
  | 'dismiss'
  | 'close'
  | 'thisItem'
  | 'viewPlans'
  | 'dealAgreedAt'
  | 'final_code_offer'
  | 'checkout_locked_title'
  | 'checkout_locked_body'
  | 'last_bought'
  | 'returningCustomerGreeting'
  | 'continue_checkout'
  | 'inviteSmartCopy'
  | 'inviteSmartCta'
  | 'invitePremiumHeadline'
  | 'invitePremiumSubtitle'
  | 'inviteQuickReply'
  | 'inviteNoPressure'
  | 'inviteSmartDeals'
  | 'invitePlayfulCopy'
  | 'invitePlayfulCta'
  | 'inviteUnlockCopy'
  | 'inviteUnlockCta'
  | 'inviteHumanCopy'
  | 'inviteHumanCta'
  | 'recoMatches'
  | 'recoOverBudget'
  | 'recoUnavailable'
  | 'recoView'
  | 'recoAdd'
  | 'recoNotForMe'
  | 'recoDismiss'
  | 'recoAriaLabel'
  | 'retentionSavedTitle'
  | 'checkoutAtPrice'
  | 'applyCouponAtCheckout'
  | 'limitReached'
  | 'itemUnavailable'
  | 'dealAccepted'
  | 'offerSessionExpired'
  | 'checkingOffer'
   | 'openingFallback'
   | 'notBargainableAssist'
  | 'typeAMessage'
  | 'copiedCheck'
  | 'planSessionLimitTitle'
  | 'planDealLimitTitle'
  | 'planSessionLimitBody'
  | 'planDealLimitBody'
  | 'offerDetected'
  | 'pressEnterToSend'
  | 'nameYourPrice'
  | 'nameYourPriceHint'
  | 'yourCartOrder'
  | 'stageMakeOffer'
  | 'listed'
  | 'negotiateCartTotal'
  | 'startNegotiation'
  | 'attemptsLeftOf'
  | 'conversationLabel'
  | 'delivered'
  | 'sending'
  | 'sendingDots'
  | 'offerTag'
  | 'counterTag'
  | 'assistantThinking'
  | 'freeShort'
  | 'offerPlaceholder'
  | 'yourOfferOrMessage'
  | 'dealAcceptedBanner'
  | 'newOrderTotal'
  | 'finalPriceLabel'
  | 'youSavedPercent'
  | 'useCodeAtCheckout'
  | 'priceLockedHint'
  | 'copiedToClipboard'
  | 'copyDiscountCode'
  | 'copiedCheckMark'
  | 'codeReady'
  | 'creatingCode'
  | 'createDiscountCode'
  | 'goToCheckout'
  | 'bargainAgain'
  | 'negotiationEndedTitle'
  | 'noDealThisTime'
  | 'continueToCheckout'
  | 'tryAgainShort'
  | 'priceNegotiation'
  | 'checkingYourOffer'
  | 'dealLocked'
  | 'noHardFeelings'
  | 'tellMeYourPrice'
  | 'generating'
  | 'sendMessage'
  | 'skipFullPrice'
  | 'skipNegotiation'
  | 'offerPlaceholderDemo'
  | 'negotiating'
  | 'attemptsLeftLabel'

const EN: Record<UiKey, string> = {
    farewell_friendly: "I understand, friend. The door's always open if you change your mind. Take care!",
    farewell_strict: 'Understood. This negotiation is closed. You may start a new session anytime.',
    farewell_playful: 'Aw, really? Well, if you change your mind, you know where I am! No hard feelings',
    attempts_exhausted: "Sorry, you've used all your attempts for this item. Maybe next time!",
    terminal_accepted: "This deal is already done! Your discount code is ready. Start a new session if you're interested in another product.",
    terminal_rejected: "This negotiation has ended. Start a new session for a different product if you'd like to bargain again.",
    terminal_expired: "This session expired. Please start a new one if you're still interested.",
    terminal_abandoned: 'This session was abandoned. Please start a new one.',
    opt_out: 'You opted out of AI pricing. Buy at the regular price instead.',
    human_support: 'I have paused automated negotiation. Please contact the store support team for help.',
    negotiate: 'Negotiate Price',
    dealTitle: "Let's make a deal",
    skip: 'Skip — buy at full price →',
    aiPowered: 'AI-powered negotiation',
    attemptsLeft: '{n} left',
    connecting: 'Connecting...',
    assistant: 'Assistant',
    notice: 'Notice',
    offered: 'Offered:',
    typeOffer: 'Type your offer...',
    typeMessage: 'Ask about this product or make an offer…',
    askProduct: 'Tell me about this product',
    online: 'Online',
    sessionEnded: 'Session ended',
    acceptDeal: 'Accept & Get Code',
    dealComplete: '✓ Deal Complete',
    youSaved: 'You saved {x}!',
    newPrice: 'New price:',
    copy: 'Copy',
    codeApply: 'Code will apply automatically at checkout.',
    bestOffer: 'Best offer',
    bestOfferPrompt: "That's too high — what's your best offer?",
    walkout: 'Walk out',
    walkoutPrompt: "I'll have to walk if that's the final price.",
    whatIncluded: "What's included?",
    whatIncludedPrompt: 'What all is included in this price?',
    optOutMsg: 'No problem — you can buy at the regular price below. You opted out of AI pricing.',
    triggerLabel: 'Negotiate Price',
    triggerSub: 'Looks a bit steep? Ask for a better price.',
    saveNow: 'Save now',
    discountHint: 'Get an instant deal',
    welcomeBack: 'Welcome back!',
    greatDeal: 'You got a great deal',
    dealWarmClose: 'It was a pleasure bargaining with you — thank you for being a valued customer. Apply your code and enjoy!',
    dealRejected: 'Looks like we couldn\u2019t quite reach a deal this time. The listed price still stands — and the door is always open. Come back anytime!',
    offersRemaining: '{n} offers remaining',
    expiresIn: 'Auto-closes in {n}',
    sendOffer: 'Send offer',
    send: 'Send',
    addToCart: 'Add to Cart',
    alternativesTitle: 'Alternatives for you',
    viewProduct: 'View product',
    overBudget: 'Above budget',
    onSale: 'On sale',
    alternativesPrompt: 'Show alternatives',
    offerEnded: 'This offer window has ended.',
    checking: 'Let me check what I can do…',
    tryAgain: 'Sorry, I couldn\u2019t check that right now. Let\u2019s try again.',
    bundle_redirect: "Happy to! Since each item is priced on its own, let me find the best per-item deal for you. I'll show you alternatives you can bargain individually — this one's deal stays open while you check.",
    bundle_coupon_redirect: "Great news — I can't combine that with another coupon, but I'll show you the best per-item price instead.",
    catalog_options_found: "I found a few verified options in the store. I've shown them below with direct links so you can check the exact details yourself.",
    catalog_exact_match: "Yes — I found a verified match in the store. It's shown below with a direct link.",
    catalog_no_match: "I couldn't find a verified match for that in the store right now. If you'd like, tell me the style or budget and I'll check again.",
    catalog_addons: "If you want to round out this order, I've put a couple of verified add-ons below — no pressure.",
    addOnsTitle: 'Add-ons for this order',
    clarify_offer_basis: 'Before I quote, is that price per item or the total for all the units? I don\'t want to give you the wrong number.',
    value_budget_clarification: 'Totally understand! Before we talk about the price, is your concern more about whether {product} delivers the results you\'re looking for, or is {price} a little outside your budget?',
    value_clarification_value_reply: 'Got it - let\'s focus on value. For {product}, the verified detail I have is: {fact}.',
    value_clarification_no_fact: 'Got it - I don\'t have verified extra details for {product} beyond the listing, so I won\'t invent any.',
    bargainTitle: 'Bargain with us',
    makeOffer: 'Make offer',
    makeOfferSub: 'Make an offer for this product',
    youOffered: 'You offered',
    counterOffer: 'Counter offer',
    finalOffer: 'Final offer',
    acceptOffer: 'Accept offer',
    yourFinalPrice: 'Your final price',
    startNew: 'Start new negotiation',
    checkOfferError: 'Something went wrong while checking your offer.',
    expiredSession: 'This offer session has expired.',
    negotiationEnded: 'This negotiation has ended.',
    privateNote: 'Private · No spam · Your price is held while you chat',
    minimise: 'Minimise chat',
    roundOf: 'Round {n} of {m}',
    lastRound: 'Last round',
    priceProgress: 'Best price so far',
    bestSoFar: 'Best:',
    railLabel: 'Down from {from} to {to}',
    priceHeld: 'Your price is held while you chat',
    shopkeeperOnline: 'Shopkeeper online',
    shippingCost: 'Shipping',
    orderTotal: 'Total',
    freeShipping: 'Free shipping',
    listedItemPrice: 'Listed item price',
    agreedPrice: 'Price on the table',
    shippingSetByStore: 'Shipping set by the store',
    itemPlusShipping: 'Item + shipping',
    beforeTaxNote: 'Taxes or duties, if any, are added at checkout.',
    onlinePaymentBenefit: 'Paying online avoids cash handling at delivery.',
    onlinePaymentSaving: 'Paying online can save you {amount} on this order.',
    tabChat: 'Chat',
    tabDeal: 'Deal',
    dealAgreed: 'Deal agreed',
    dealClosed: 'Deal closed',
    dealAtGlance: 'Deal at a glance',
    yourNegotiation: 'Your negotiation',
    todaysGoal: "Today's goal",
    goalCloses: 'closes {time}',
    thisStoreRuns: 'This store runs: {persona}',
    jumpToLatest: 'Jump to latest ({n})',
    dismiss: 'Dismiss',
    close: 'Close',
    thisItem: 'This item',
    viewPlans: 'View plans & limits',
    final_code_offer: "That's the last I can do — here's a real one-time code at {price}: {code}. If you'd rather wait, that's completely fine; the choice is yours.",
    checkout_locked_title: 'Your checkout is open',
    checkout_locked_body: "We've closed bargain chat while you finish this order. Come back after you buy something, and I'll be ready with a fresh deal.",
    last_bought: 'Last bought: {product} for {price} on {date}.',
    returningCustomerGreeting: 'Welcome back! You previously picked up {product}. Looking for something similar today?',
    continue_checkout: 'Continue checkout',
    dealAgreedAt: 'Deal agreed at {price}',
    inviteSmartCopy: "Got a price in mind? 💬 Let's talk.",
    inviteSmartCta: 'Make an offer',
    invitePremiumHeadline: 'Got a price in mind?',
    invitePremiumSubtitle: "Let's chat and make a better deal! 🚀",
    inviteQuickReply: 'Quick Reply',
    inviteNoPressure: 'No Pressure',
    inviteSmartDeals: 'Smart Deals',
    invitePlayfulCopy: 'Think you can beat this price? 😏',
    invitePlayfulCta: 'Challenge the price',
    inviteUnlockCopy: 'Your personal deal awaits ✨',
    inviteUnlockCta: 'Unlock your deal',
    inviteHumanCopy: 'Bhai, price ki baat karein? 😄',
    inviteHumanCta: "Let's negotiate",
    recoMatches: '{n} better matches found',
    recoOverBudget: 'Over budget',
    recoUnavailable: 'Unavailable',
    recoView: 'View',
    recoAdd: 'Add',
    recoNotForMe: 'Not for me',
    recoDismiss: 'Dismiss {product}',
    recoAriaLabel: 'Suggested alternatives',
    retentionSavedTitle: 'We saved your best price — here is a one-time code:',
    checkoutAtPrice: 'Checkout at your price',
    applyCouponAtCheckout: 'Apply code {code} at checkout',
    limitReached: 'Limit reached',
    itemUnavailable: 'This item is unavailable',
    dealAccepted: 'Deal accepted',
    offerSessionExpired: 'Offer session expired',
    checkingOffer: 'Checking your offer',
    openingFallback: 'Welcome! What price were you thinking?',
    notBargainableAssist: "I can't negotiate the price on this one, but I'm happy to help - ask me about fit, fabric, sizing, delivery, or anything else.",
    typeAMessage: 'Type a message',
    copiedCheck: '✓ Copied',
    planSessionLimitTitle: 'This month’s bargain sessions are used up',
    planDealLimitTitle: 'This month’s slate of deals has been filled',
    planSessionLimitBody: 'New bargain sessions reopen when the plan resets each month. The limit depends on the store’s plan.',
    planDealLimitBody: 'Bargaining is active but the plan’s monthly deal limit is full for now. It resets with the next billing period.',
    offerDetected: 'Offer detected',
    pressEnterToSend: 'Press Enter to send',
    nameYourPrice: 'Name Your Price',
    nameYourPriceHint: 'Name your price or ask a question',
    yourCartOrder: 'your cart order',
    stageMakeOffer: 'Make me an offer…',
    listed: 'Listed:',
    negotiateCartTotal: 'Negotiate the whole cart total',
    startNegotiation: 'Start price negotiation',
    attemptsLeftOf: 'Attempts left: {n}/{m}',
    conversationLabel: 'Negotiation conversation',
    delivered: 'Delivered',
    sending: 'Sending',
    sendingDots: 'Sending…',
    offerTag: 'Offered',
    counterTag: 'Counter',
    assistantThinking: 'Assistant is thinking',
    freeShort: 'Free',
    offerPlaceholder: 'e.g. "{symbol}400" or "I will think about it"',
    yourOfferOrMessage: 'Your offer or message',
    dealAcceptedBanner: 'Deal Accepted!',
    newOrderTotal: 'New order total:',
    finalPriceLabel: 'Final price:',
    youSavedPercent: 'You saved {x} ({n}%)',
    useCodeAtCheckout: 'Use this single-use code at checkout, valid 24h:',
    priceLockedHint: 'Your price is locked. Confirm below to create a one-time checkout code.',
    copiedToClipboard: 'Copied to clipboard',
    copyDiscountCode: 'Copy discount code',
    copiedCheckMark: 'Copied ✓',
    codeReady: 'Code is ready — copy it and apply at checkout.',
    creatingCode: 'Creating code…',
    createDiscountCode: 'Create My Discount Code',
    goToCheckout: 'Go to Checkout',
    bargainAgain: 'Bargain again',
    negotiationEndedTitle: 'Negotiation Ended',
    noDealThisTime: 'Attempts exhausted. No deal this time.',
    continueToCheckout: 'Continue to Checkout',
    tryAgainShort: 'Try again',
    priceNegotiation: 'Price negotiation',
    checkingYourOffer: 'Checking your offer…',
    dealLocked: 'Deal locked. Enjoy your price.',
    noHardFeelings: 'No hard feelings — the door is always open.',
    tellMeYourPrice: 'Tell me what you have in mind and we will find a fair price.',
    generating: 'Generating…',
    sendMessage: 'Send message',
    skipFullPrice: 'Skip — buy at full price ({price})',
    skipNegotiation: 'Skip negotiation and buy at full price',
    offerPlaceholderDemo: 'Make an offer (e.g. "{symbol}{amount}" or "I will think about it")',
    negotiating: 'negotiating…',
    attemptsLeftLabel: 'Attempts left: {n}',
  }

type Translations = Partial<Record<UiKey, string>>

const I18N: Record<UiLang, Translations> & { en: Record<UiKey, string> } = {
  en: EN,
  hinglish: {
    farewell_friendly: 'Theek hai dost, door hamesha khula hai. Agar mann badle toh bata dena. Dhyaan rakhna!',
    farewell_strict: 'Samajh gaya. Yeh baat-cheet yahin khatam hoti hai. Aap kabhi bhi naya session shuru kar sakte ho.',
    farewell_playful: 'Arre seriously? Koi baat nahi, koi hard feelings nahi! Jab mann kare aa jao',
    attempts_exhausted: 'Sorry, is product ke liye aapke saare attempts khatam ho gaye. Agli baar zaroor!',
    terminal_accepted: 'Yeh deal ho chuki hai! Aapka discount code ready hai. Naya product lena ho toh naya session shuru kijiye.',
    terminal_rejected: 'Yeh negotiation khatam ho gaya. Kisi aur product ke liye naya session shuru kar sakte hain.',
    terminal_expired: 'Yeh session expire ho gaya. Agar ab bhi interested ho toh naya shuru karo.',
    terminal_abandoned: 'Yeh session band ho gaya. Naya shuru karein.',
    opt_out: 'Aapne AI pricing se opt-out kar diya. Regular price par buy kar sakte hain.',
    human_support: 'Maine automated negotiation rok diya hai. Madad ke liye store support team se sampark kijiye.',
    negotiate: 'Bhaw Bolo',
    dealTitle: 'Chalo deal karte hain',
    skip: 'Skip karo — full price par kharido →',
    aiPowered: 'AI-powered negotiation',
    attemptsLeft: '{n} baaki',
    connecting: 'Connect ho raha hai...',
    assistant: 'Assistant',
    notice: 'Notice',
    offered: 'Offer:',
    typeOffer: 'Apni bhaw likho...',
    typeMessage: 'Is product ke baare mein poochho ya offer bhejo…',
    askProduct: 'Is product ke baare mein batao',
    online: 'Online',
    sessionEnded: 'Session khatam',
    acceptDeal: 'Deal Accept karo & Code Lo',
    dealComplete: '✓ Deal Complete',
    youSaved: 'Aapne bachaye {x}!',
    newPrice: 'Nayi qeemat:',
    copy: 'Copy',
    codeApply: 'Code checkout par automatically lag jayega.',
    bestOffer: 'Best offer',
    bestOfferPrompt: 'Yeh zyada hai — aapka best offer kya hoga?',
    walkout: 'Walk out',
    walkoutPrompt: 'Agar yehi final price hai toh main chala jaunga.',
    whatIncluded: 'Isme kya kya included hai?',
    whatIncludedPrompt: 'Is price mein kya kya milta hai?',
    optOutMsg: 'Koi baat nahi — aap regular price par buy kar sakte ho. Aapne AI pricing se opt-out kiya.',
    triggerLabel: 'Bhaw Bolo',
    triggerSub: 'Bhaw thoda zyada lag raha hai? Better price maango.',
    saveNow: 'Abhi bachao',
    discountHint: 'Instant deal pao',
    welcomeBack: 'Phir se welcome!',
    greatDeal: 'Aapko badiya deal mili!',
    dealWarmClose: 'Aapke saath mol-bhav karke bahut acha laga — dhanyavaad! Code lagao aur mazaa lo!',
    dealRejected: 'Lagta hai is baar deal nahi ban saki. List price wahi rahegi — aur darwaza hamesha khula hai. Phir aaiye!',
    tabChat: 'Baatchit',
    tabDeal: 'Deal',
    offersRemaining: '{n} offers baaki',
    expiresIn: '{n} mein band hoga',
    sendOffer: 'Offer bhejo',
    send: 'Bhejo',
    addToCart: 'Cart mein jodo',
    alternativesTitle: 'Aapke liye options',
    viewProduct: 'Product dekho',
    overBudget: 'Budget se upar',
    onSale: 'Sale par',
    alternativesPrompt: 'Kuch aur options dikhao',
    offerEnded: 'Yeh offer window khatam ho gayi hai.',
    checking: 'Chalo dekhte hain kya kar sakta hoon…',
    tryAgain: 'Maaf karna, abhi check nahi kar paya. Phir try karein.',
    bundle_redirect: 'Koi baat nahi! Har item ki apni alag deal hoti hai. Main aapko har item ke liye best offer dhoond kar dikha deta hoon — alternatives mukhtalif prices par bargain kar sakte hain. Is item ki deal bhi khuli rahegi.',
    bundle_coupon_redirect: "Acchi khabar — main doosre coupon ke saath combine nahi kar sakta, lekin best per-item price zaroor dikhata hoon.",
    clarify_offer_basis: 'Bas confirm kar dete hain: ye price har item ka hai ya saare units ka total? Main galat number nahi batana chahta.',
    value_budget_clarification: 'Samajh gaya! Price pe baat karne se pehle, kya aapka concern zyada is baare me hai ki {product} aapko results dega ya {price} aapke budget se thoda bahar hai?',
    value_clarification_value_reply: 'Samajh gaya - pehle value dekhte hain. {product} ke liye verified detail ye hai: {fact}.',
    value_clarification_no_fact: 'Samajh gaya - {product} ke liye listing se zyada verified details mere paas nahi hain, main kuch naya nahi banata.',
    bargainTitle: 'Hamse moal bhaav karein',
    makeOffer: 'Offer karein',
    makeOfferSub: 'Is product ke liye offer karein',
    youOffered: 'Aapka offer',
    counterOffer: 'Counter offer',
    finalOffer: 'Final offer',
    acceptOffer: 'Offer sweekar karein',
    yourFinalPrice: 'Aapki final price',
    startNew: 'Nayi negotiation shuru karein',
    checkOfferError: 'Sorry, aapka offer check karte waqt kuch galat ho gaya.',
    expiredSession: 'Ye offer session expire ho gaya hai.',
    negotiationEnded: 'Ye negotiation khatam ho gayi hai.',
    privateNote: 'Private · Koi spam nahi · Aapki price chat ke dauran hold rehti hai',
    minimise: 'Chat chhota karein',
    roundOf: 'Round {n} / {m}',
    lastRound: 'Aakhri round',
    priceProgress: 'Ab tak ki best price',
    bestSoFar: 'Best:',
    railLabel: '{from} se {to} tak',
    priceHeld: 'Chat ke dauran aapki price hold hai',
    shopkeeperOnline: 'Dukaandar online',
    shippingCost: 'Shipping',
    orderTotal: 'Total',
    freeShipping: 'Free shipping',
    listedItemPrice: 'Listed item price',
    agreedPrice: 'Table par price',
    shippingSetByStore: 'Store dwara tay shipping',
    itemPlusShipping: 'Item + shipping',
    beforeTaxNote: 'Tax ya duty, agar ho, checkout par add hote hain.',
    onlinePaymentBenefit: 'Online pay karne se delivery par cash sambhalne se bachat hoti hai.',
    onlinePaymentSaving: 'Online pay karne par is order par {amount} ki bachat ho sakti hai.',
    dealAgreed: 'Deal pakka',
    dealClosed: 'Deal band',
    dealAtGlance: 'Deal ek nazar mein',
    yourNegotiation: 'Aapki baat-cheet',
    todaysGoal: 'Aaj ka target',
    goalCloses: '{time} ko band hoga',
    thisStoreRuns: 'Yeh store chala raha hai: {persona}',
    jumpToLatest: 'Latest par jayein ({n})',
    dismiss: 'Hata dein',
    close: 'Band karein',
    thisItem: 'Yeh item',
    viewPlans: 'Plans aur limits dekhein',
    final_code_offer: "Yahi main aakhri kar sakta hoon — yahaan {price} ka asli one-time code hai: {code}. Agar aap rukna chahte hain, bilkul theek hai; faisla aapka hai.",
    checkout_locked_title: 'Aapka checkout khul gaya hai',
    checkout_locked_body: 'Is order ko poora karte hue maine bargain chat band kar diya hai. Kuch khareedne ke baad wapas aayein, main naye deal ke saath yahin rahunga.',
    last_bought: 'Aakhri kharida: {product}, {price}, {date}.',
    continue_checkout: 'Checkout jaari rakhein',
    dealAgreedAt: 'Deal {price} par pakka',
    inviteSmartCopy: 'Kya aapke paas koi price hai? 💬 Baat karte hain.',
    inviteSmartCta: 'Offer karein',
    invitePremiumHeadline: 'Kya aapke paas koi price hai?',
    invitePremiumSubtitle: 'Chalo baat karke behtar deal banayein! 🚀',
    inviteQuickReply: 'Quick Reply',
    inviteNoPressure: 'No Pressure',
    inviteSmartDeals: 'Smart Deals',
    invitePlayfulCopy: 'Kya aap is price ko har sakte hain? 😏',
    invitePlayfulCta: 'Price ko challenge karein',
    inviteUnlockCopy: 'Aapka personal deal intezaar kar raha hai ✨',
    inviteUnlockCta: 'Apna deal unlock karein',
    inviteHumanCopy: 'Bhai, price ki baat karein? 😄',
    inviteHumanCta: 'Bargain karein',
    recoMatches: '{n} behtar options mile',
    recoOverBudget: 'Budget se upar',
    recoUnavailable: 'Available nahi',
    recoView: 'Dekhein',
    recoAdd: 'Add karein',
    recoNotForMe: 'Mere liye nahi',
    recoDismiss: '{product} hataayein',
    recoAriaLabel: 'Suggest kiye gaye vikalp',
    checkingOffer: 'Aapka offer dekh raha hoon',
    conversationLabel: 'Bargain ki baatcheet',
    delivered: 'Pahunch gaya',
    sending: 'Bhej raha hoon',
    offerTag: 'Aapne offer diya',
    counterTag: 'Counter price',
    yourOfferOrMessage: 'Aapka offer ya message',
    dealAcceptedBanner: 'Deal pakka gaya!',
    goToCheckout: 'Checkout par jayein',
    continueToCheckout: 'Checkout jaari rakhein',
    tryAgainShort: 'Dobara koshish karein',
  },
  hi: {
    farewell_friendly: 'समझ गया दोस्त, दरवाज़ा हमेशा खुला है। अगर मन बदले तो बता देना। ध्यान रखना!',
    farewell_strict: 'समझ गया। यह सौदेबाज़ी समाप्त होती है। आप कभी भी नया सेशन शुरू कर सकते हैं।',
    farewell_playful: 'अरे सच में? कोई बात नहीं, कोई गिला नहीं! जब मन हो आ जाइए',
    attempts_exhausted: 'क्षमा करें, इस वस्तु के लिए आपके सारे प्रयास समाप्त हो गए। अगली बार ज़रूर!',
    terminal_accepted: 'यह सौदा हो चुका है! आपका डिस्काउंट कोड तैयार है। दूसरा उत्पाद लेना हो तो नया सेशन शुरू करें।',
    terminal_rejected: 'यह सौदेबाज़ी समाप्त हो गई है। दूसरे उत्पाद के लिए नया सेशन शुरू करें।',
    terminal_expired: 'यह सेशन समाप्त हो गया। यदि फिर भी रुचि है तो नया शुरू करें।',
    terminal_abandoned: 'यह सेशन बंद हो गया। कृपया नया शुरू करें।',
    opt_out: 'आपने AI मूल्य-निर्धारण से ऑप्ट-आउट कर लिया। नियमित कीमत पर खरीद सकते हैं।',
    human_support: 'मैंने स्वचालित मूल्य-बातचीत रोक दी है। सहायता के लिए स्टोर सपोर्ट टीम से संपर्क करें।',
    negotiate: 'भाव मोल करें',
    dealTitle: 'चलिए सौदा करते हैं',
    skip: 'छोड़ें — पूरी कीमत पर खरीदें →',
    aiPowered: 'AI-संचालित सौदेबाज़ी',
    attemptsLeft: '{n} बाकी',
    connecting: 'कनेक्ट हो रहा है...',
    assistant: 'सहायक',
    notice: 'सूचना',
    offered: 'ऑफ़र:',
    typeOffer: 'अपना भाव लिखें...',
    typeMessage: 'इस उत्पाद के बारे में पूछें या ऑफ़र भेजें…',
    askProduct: 'इस उत्पाद के बारे में बताइए',
    online: 'ऑनलाइन',
    sessionEnded: 'सेशन समाप्त',
    acceptDeal: 'सौदा स्वीकारें और कोड पाएँ',
    dealComplete: '✓ सौदा पूर्ण',
    youSaved: 'आपने बचाए {x}!',
    newPrice: 'नई कीमत:',
    copy: 'कॉपी',
    codeApply: 'कोड चेकआउट पर स्वतः लागू होगा।',
    bestOffer: 'सर्वोत्तम भाव',
    bestOfferPrompt: 'यह बहुत ज़्यादा है — आपका सबसे अच्छा भाव क्या होगा?',
    walkout: 'चले जाओ',
    walkoutPrompt: 'अगर यही अंतिम कीमत है तो मैं चला जाऊँगा।',
    whatIncluded: 'क्या-क्या शामिल है?',
    whatIncludedPrompt: 'इस कीमत में क्या-क्या मिलता है?',
    optOutMsg: 'कोई बात नहीं — आप नियमित कीमत पर खरीद सकते हैं। आपने AI मूल्य-निर्धारण से ऑप्ट-आउट किया।',
    triggerLabel: 'भाव मोल करें',
    triggerSub: 'कीमत थोड़ी ज़्यादा लग रही है? बेहतर कीमत माँगें।',
    saveNow: 'अभी बचाएँ',
    discountHint: 'तुरंत डील पाएँ',
    welcomeBack: 'फिर से स्वागत है!',
    greatDeal: 'आपको कमाल की डील मिली!',
    dealWarmClose: 'आपसे भाव-ताव करके बहुत अच्छा लगा — धन्यवाद! कोड लगाइए और आनंद लीजिए!',
    dealRejected: 'लगता है इस बार डील नहीं बन सकी। सूचीबद्ध कीमत वही रहेगी — और दरवाज़ा हमेशा खुला है। फिर आइए!',
    tabChat: 'बातचीत',
    tabDeal: 'डील',
    offersRemaining: '{n} ऑफ़र बाकी',
    expiresIn: '{n} में बंद होगा',
    sendOffer: 'ऑफ़र भेजें',
    send: 'भेजें',
    addToCart: 'कार्ट में जोड़ें',
    alternativesTitle: 'आपके लिए विकल्प',
    viewProduct: 'उत्पाद देखें',
    overBudget: 'बजट से ऊपर',
    onSale: 'ऑफ़र पर',
    alternativesPrompt: 'कुछ और विकल्प दिखाएँ',
    offerEnded: 'यह ऑफ़र विंडो समाप्त हो गई है।',
    checking: 'देखता हूँ क्या कर सकता हूँ…',
    tryAgain: 'क्षमा करें, अभी जाँच नहीं कर सका। फिर से कोशिश करें।',
    bundle_redirect: 'कोई बात नहीं! हर वस्तु की अपनी अलग डील होती है। मैं हर वस्तु के लिए सबसे अच्छा ऑफ़र दिखाता हूँ — आप विकल्पों को अलग-अलग कीमतों पर मोल-भाव कर सकते हैं। इस वस्तु की डील भी खुली रहेगी।',
    bundle_coupon_redirect: 'अच्छी खबर — मैं इसे दूसरे कूपन के साथ जोड़ नहीं सकता, लेकिन सबसे अच्छी प्रति-वस्तु कीमत ज़रूर दिखाऊँगा।',
    clarify_offer_basis: 'बस पुष्टि कर दें: यह कीमत प्रति वस्तु है या सभी इकाइयों का कुल? मैं गलत राशि नहीं बताना चाहता।',
    value_budget_clarification: 'समझ गया! कीमत पर बात करने से पहले, क्या आपकी चिंता ज़्यादा इस बारे में है कि {product} आपको वे परिणाम देगा जो आप चाहते हैं, या {price} आपके बजट से थोड़ा बाहर है?',
    value_clarification_value_reply: 'समझ गया - पहले मूल्य देखते हैं। {product} के लिए मेरे पास सत्यापित विवरण यह है: {fact}.',
    value_clarification_no_fact: 'समझ गया - {product} के लिए सूची से परे मेरे पास कोई सत्यापित अतिरिक्त जानकारी नहीं है, मैं कुछ नहीं बनाऊँगा।',
    bargainTitle: 'हमसे मोलभाव करें',
    makeOffer: 'ऑफ़र करें',
    makeOfferSub: 'इस उत्पाद के लिए ऑफ़र दें',
    youOffered: 'आपका ऑफ़र',
    counterOffer: 'जवाबी ऑफ़र',
    finalOffer: 'आख़िरी ऑफ़र',
    acceptOffer: 'ऑफ़र स्वीकारें',
    yourFinalPrice: 'आपकी अंतिम कीमत',
    startNew: 'नई बातचीत शुरू करें',
    checkOfferError: 'आपके ऑफ़र की जाँच में कुछ गड़बड़ हो गई।',
    expiredSession: 'यह ऑफ़र सत्र समाप्त हो गया है।',
    negotiationEnded: 'यह मोलभाव समाप्त हो गया है।',
    privateNote: 'निजी · कोई स्पैम नहीं · चैट के दौरान आपकी कीमत सुरक्षित रहती है',
    minimise: 'चैट छोटा करें',
    roundOf: 'राउंड {n} / {m}',
    lastRound: 'आख़िरी राउंड',
    priceProgress: 'अब तक की सबसे अच्छी कीमत',
    bestSoFar: 'सबसे अच्छा:',
    railLabel: '{from} से घटकर {to}',
    priceHeld: 'बातचीत के दौरान आपकी कीमत सुरक्षित रहती है',
    shopkeeperOnline: 'दुकानदार ऑनलाइन',
    shippingCost: 'शिपिंग',
    orderTotal: 'कुल',
    freeShipping: 'मुफ़्त शिपिंग',
    listedItemPrice: 'सूचीबद्ध वस्तु मूल्य',
    agreedPrice: 'तय मूल्य',
    shippingSetByStore: 'दुकान द्वारा निर्धारित शिपिंग',
    itemPlusShipping: 'वस्तु + शिपिंग',
    beforeTaxNote: 'कर या शुल्क, यदि कोई हो, चेकआउट पर जोड़े जाएँगे।',
    onlinePaymentBenefit: 'ऑनलाइन भुगतान से डिलीवरी पर नकद संभालने से बचा जा सकता है।',
    onlinePaymentSaving: 'ऑनलाइन भुगतान करने पर इस ऑर्डर पर {amount} की बचत हो सकती है।',
    dealAgreed: 'सौदा तय',
    dealClosed: 'सौदा बंद',
    dealAtGlance: 'सौदा एक नज़र में',
    yourNegotiation: 'आपकी बातचीत',
    todaysGoal: 'आज का लक्ष्य',
    goalCloses: '{time} को बंद होगा',
    thisStoreRuns: 'यह दुकान चला रहा है: {persona}',
    jumpToLatest: 'नवीनतम पर जाएँ ({n})',
    dismiss: 'हटाएँ',
    close: 'बंद करें',
    thisItem: 'यह वस्तु',
    viewPlans: 'प्लान और सीमाएँ देखें',
    final_code_offer: 'यही मैं अंतिम कर सकता हूँ — यह {price} का वास्तविक one-time कोड है: {code}। अगर आप प्रतीक्षा करना चाहें, बिलकुल ठीक है; निर्णय आपका है।',
    checkout_locked_title: 'आपका चेकआउट खुल गया है',
    checkout_locked_body: 'इस ऑर्डर को पूरा करते समय मैंने बार्गेन चैट बंद कर दी है। खरीदारी के बाद वापस आएँ, मैं नए सौदे के साथ यहीं रहूँगा।',
    last_bought: 'अंतिम खरीद: {product}, {price}, {date}।',
    continue_checkout: 'चेकआउट जारी रखें',
    dealAgreedAt: '{price} पर सौदा तय',
    inviteSmartCopy: 'क्या आपके पास कोई कीमत है? 💬 बात करते हैं।',
    inviteSmartCta: 'ऑफ़र करें',
    invitePremiumHeadline: 'क्या आपके पास कोई कीमत है?',
    invitePremiumSubtitle: 'बात करके बेहतर सौदा करते हैं! 🚀',
    inviteQuickReply: 'त्वरित जवाब',
    inviteNoPressure: 'बिना दबाव',
    inviteSmartDeals: 'स्मार्ट सौदे',
    invitePlayfulCopy: 'क्या आप इस कीमत को हरा सकते हैं? 😏',
    invitePlayfulCta: 'कीमत को चुनौती दें',
    inviteUnlockCopy: 'आपका निजी सौदा इंतज़ार कर रहा है ✨',
    inviteUnlockCta: 'अपना सौदा खोलें',
    inviteHumanCopy: 'भाई, कीमत की बात करें? 😄',
    inviteHumanCta: 'सौदेबाज़ी करें',
    recoMatches: '{n} बेहतर विकल्प मिले',
    recoOverBudget: 'बजट से ऊपर',
    recoUnavailable: 'उपलब्ध नहीं',
    recoView: 'देखें',
    recoAdd: 'जोड़ें',
    recoNotForMe: 'मेरे लिए नहीं',
    recoDismiss: '{product} हटाएँ',
    recoAriaLabel: 'सुझाए गए विकल्प',
    checkingOffer: 'आपका ऑफ़र देख रहा हूँ',
    conversationLabel: 'सौदेबाज़ी की बातचीत',
    delivered: 'पहुँच गया',
    sending: 'भेज रहा हूँ',
    offerTag: 'आपने ऑफ़र दिया',
    counterTag: 'जवाबी कीमत',
    yourOfferOrMessage: 'आपका ऑफ़र या संदेश',
    dealAcceptedBanner: 'सौदा तय हो गया!',
    goToCheckout: 'चेकआउट पर जाएँ',
    continueToCheckout: 'चेकआउट जारी रखें',
    tryAgainShort: 'फिर से कोशिश करें',
  },
  ta: {
    farewell_friendly: 'புரிந்தது நண்பரே, கதவு எப்போதும் திறந்தே உள்ளது. மனம் மாறினால் சொல்லுங்கள். பார்த்துக்கொள்ளுங்கள்!',
    farewell_strict: 'புரிந்தது. இந்தப் பேச்சுவார்த்தை முடிந்தது. எப்போது வேண்டுமானாலும் புதிய அமர்வைத் தொடங்கலாம்.',
    farewell_playful: 'ஓ, உண்மையா? பரவாயில்லை, எந்த மனக்கசப்பும் இல்லை! மனம் வந்தால் வாருங்கள்',
    attempts_exhausted: 'மன்னிக்கவும், இந்தப் பொருளுக்கான அனைத்து முயற்சிகளும் முடிந்துவிட்டன. அடுத்த முறை நிச்சயம்!',
    terminal_accepted: 'இந்த ஒப்பந்தம் முடிந்துவிட்டது! உங்கள் தள்ளுபடி குறியீடு தயாராக உள்ளது. வேறு தயாரிப்பு வேண்டுமானால் புதிய அமர்வைத் தொடங்குங்கள்.',
    terminal_rejected: 'இந்தப் பேச்சுவார்த்தை முடிந்தது. வேறு தயாரிப்புக்கு புதிய அமர்வைத் தொடங்கலாம்.',
    terminal_expired: 'இந்த அமர்வு காலாவதியானது. ஆர்வம் இருந்தால் புதியதாகத் தொடங்குங்கள்.',
    terminal_abandoned: 'இந்த அமர்வு கைவிடப்பட்டது. புதியதாகத் தொடங்குங்கள்.',
    opt_out: 'AI விலையிலிருந்து விலகிவிட்டீர்கள். நீங்கள் நியம விலையில் வாங்கலாம்.',
    human_support: 'நான் தானியங்கி விலைப் பேச்சுவார்த்தையை நிறுத்திவிட்டேன். உதவிக்கு கடை ஆதரவு குழுவைத் தொடர்பு கொள்ளவும்.',
    negotiate: 'விலை பேசுங்கள்',
    dealTitle: 'ஒப்பந்தம் செய்வோம்',
    skip: 'தவிர்க்கவும் — முழு விலையில் வாங்குங்கள் →',
    aiPowered: 'AI அடிப்படையிலான பேச்சுவார்த்தை',
    attemptsLeft: '{n} மீதம்',
    connecting: 'இணைக்கிறது...',
    assistant: 'உதவியாளர்',
    notice: 'அறிவிப்பு',
    offered: 'ஆஃபர்:',
    typeOffer: 'உங்கள் விலையை எழுதுங்கள்...',
    typeMessage: 'இந்த தயாரிப்பைப் பற்றிக் கேளுங்கள் அல்லது சலுகை அனுப்புங்கள்…',
    askProduct: 'இந்த தயாரிப்பைப் பற்றி சொல்லுங்கள்',
    online: 'ஆன்லைன்',
    sessionEnded: 'அமர்வு முடிந்தது',
    acceptDeal: 'ஒப்பந்தத்தை ஏற்று குறியீடு பெறுக',
    dealComplete: '✓ ஒப்பந்தம் முடிந்தது',
    youSaved: 'நீங்கள் சேமித்தது {x}!',
    newPrice: 'புதிய விலை:',
    copy: 'நகலெடு',
    codeApply: 'குறியீடு சரிபார்ப்பில் தானாகப் பயன்படும்.',
    bestOffer: 'சிறந்த ஆஃபர்',
    bestOfferPrompt: 'இது அதிகம் — உங்கள் சிறந்த ஆஃபர் என்ன?',
    walkout: 'வெளியேறு',
    walkoutPrompt: 'இதுவே இறுதி விலை என்றால் நான் சென்று விடுவேன்.',
    whatIncluded: 'என்னென்ன சேர்க்கப்பட்டுள்ளது?',
    whatIncludedPrompt: 'இந்த விலையில் என்னென்ன கிடைக்கும்?',
    optOutMsg: 'பரவாயில்லை — நீங்கள் நியம விலையில் வாங்கலாம். AI விலையிலிருந்து விலகியுள்ளீர்கள்.',
    triggerLabel: 'விலை பேசுங்கள்',
    triggerSub: 'விலை கொஞ்சம் அதிகமாக இருக்கிறதா? சிறந்த விலை கேளுங்கள்.',
    saveNow: 'இப்போதே சேமியுங்கள்',
    discountHint: 'உடனடி ஒப்பந்தம் பெறுங்கள்',
    welcomeBack: 'மீண்டும் வரவேற்கிறோம்!',
    greatDeal: 'பெரிய டீல் கிடைத்தது!',
    dealWarmClose: 'உங்களுடன் பேரம் பேசியது மகிழ்ச்சி — நன்றி! குறியீட்டை பயன்படுத்தி மகிழுங்கள்!',
    dealRejected: 'இந்த முறை ஒப்பந்தம் ஏற்படவில்லை. பட்டியலிட்ட விலை அப்படியே இருக்கும் — வாசல் எப்போதும் திறந்தே உள்ளது. மீண்டும் வாருங்கள்!',
    tabChat: 'அரட்டை',
    tabDeal: 'ஒப்பந்தம்',
    offersRemaining: '{n} சலுகைகள் மீதம்',
    expiresIn: '{n} இல் முடியும்',
    sendOffer: 'ஆஃபரை அனுப்பு',
    send: 'அனுப்பு',
    addToCart: 'கார்ட்டில் சேர்',
    alternativesTitle: 'உங்களுக்கான மாற்றுகள்',
    viewProduct: 'தயாரிப்பைப் பார்',
    overBudget: 'பட்ஜெட்டுக்கு மேல்',
    onSale: 'சலுகையில்',
    alternativesPrompt: 'வேறு விருப்பங்களைக் காட்டு',
    offerEnded: 'இந்த சலுகை காலம் முடிந்துவிட்டது.',
    checking: 'என்ன செய்ய முடியும் என்று பார்க்கிறேன்…',
    tryAgain: 'மன்னிக்கவும், இப்போது சரிபார்க்க முடியவில்லை. மீண்டும் முயற்சிப்போம்.',
    bundle_redirect: 'பரவாயில்லை! ஒவ்வொரு பொருளுக்கும் அதன் சொந்த விலைப்பேச்சு உள்ளது. ஒவ்வொன்றுக்கும் சிறந்த ஒப்பந்தத்தைக் காட்டுகிறேன் — மாற்றுகளைத் தனியாகப் பேரம் பேசலாம். இந்தப் பொருளின் ஒப்பந்தம் திறந்தே இருக்கும்.',
    bundle_coupon_redirect: 'நல்ல செய்தி — மற்றொரு கூப்பனுடன் இதை இணைக்க முடியாது, ஆனால் சிறந்த பொருள் விலையைக் காட்டுகிறேன்.',
    clarify_offer_basis: 'ஒரு சிறு உறுதிப்பாடு: இந்த விலை ஒவ்வொரு பொருளுக்கா அல்லது அனைத்து அலகுகளுக்கும் மொத்தமா? தவறான தொகையைச் சொல்ல விரும்பவில்லை.',
    value_budget_clarification: 'புரிந்து கொண்டேன்! விலையைப் பற்றி பேசுவதற்கு முன், {product} உங்கள் எதிர்பார்க்கும் முடிவுகளை தருவதா என்பதா, அல்லது {price} உங்கள் பட்ஜெட்டுக்கு சற்று அதிகமா என்பதா என்ன கவலை?',
    value_clarification_value_reply: 'புரிந்து கொண்டேன் - முதலில் மதிப்பைப் பார்ப்போம். {product} க்கு என்னிடம் உள்ள சரிபார்க்கப்பட்ட விவரம்: {fact}.',
    value_clarification_no_fact: 'புரிந்து கொண்டேன் - {product} க்கு பட்டியலுக்கு அப்பால் சரிபார்க்கப்பட்ட கூடுதல் தகவல் என்னிடம் இல்லை; நான் புதிதாக ஏதும் சொல்லமாட்டேன்.',
    bargainTitle: 'எங்களுடன் பேரம் பேசுங்கள்',
    makeOffer: 'சலுகை வழங்கு',
    makeOfferSub: 'இந்த தயாரிப்புக்கு சலுகை வழங்குங்கள்',
    youOffered: 'உங்கள் சலுகை',
    counterOffer: 'எதிர்ச்சலுகை',
    finalOffer: 'இறுதிச்சலுகை',
    acceptOffer: 'சலுகையை ஏற்கவும்',
    yourFinalPrice: 'உங்கள் இறுதி விலை',
    startNew: 'புதிய பேரம் தொடங்கு',
    checkOfferError: 'உங்கள் சலுகையை சரிபார்க்கும்போது ஏதோ தவறு ஏற்பட்டது.',
    expiredSession: 'இந்த சலுகை அமர்வு முடிவடைந்தது.',
    negotiationEnded: 'இந்த பேரம் முடிவடைந்தது.',
    privateNote: 'தனிப்பட்ட · ஸ்பேம் இல்லை · பேசிக் கொண்டிருக்கும்போது உங்கள் விலை பாதுகாக்கப்படுகிறது',
    minimise: 'அரட்டையை சுருக்கவும்',
    roundOf: 'சுற்று {n} / {m}',
    lastRound: 'கடைசி சுற்று',
    priceProgress: 'இதுவரை சிறந்த விலை',
    bestSoFar: 'சிறந்தது:',
    railLabel: '{from} இலிருந்து {to} வரை',
    priceHeld: 'பேசுவதின்போது உங்கள் விலை பாதுகாக்கப்படுகிறது',
    shopkeeperOnline: 'கடைக்காரர் ஆன்லைன்',
    shippingCost: 'ஷிப்பிங்',
    orderTotal: 'மொத்தம்',
    freeShipping: 'இலவச ஷிப்பிங்',
    dealAgreed: 'ஒப்பந்தம் உறுதி',
    dealClosed: 'ஒப்பந்தம் முடிந்தது',
    dealAtGlance: 'ஒப்பந்தம் ஒரு பார்வையில்',
    yourNegotiation: 'உங்கள் பேச்சு',
    todaysGoal: 'இன்றைய இலக்கு',
    goalCloses: '{time}ல் மூடப்படும்',
    thisStoreRuns: 'இந்தக் கடை இயக்கப்படுகிறது: {persona}',
    jumpToLatest: 'சமீபத்தியதிற்குச் செல்ல ({n})',
    dismiss: 'நீக்கு',
    close: 'மூடு',
    thisItem: 'இந்தப் பொருள்',
    viewPlans: 'திட்டங்களையும் வரம்புகளையும் காண்க',
    final_code_offer: 'என்னால் இதுவே இறுதியாக முடியும் — இதோ {price}க்கான உண்மையான one-time குறியீடு: {code}. காத்திருக்க விரும்பினால் அதுவும் சரி; முடிவு உங்களுடையது.',
    checkout_locked_title: 'உங்கள் செக்ஆவுட் திறக்கப்பட்டது',
    checkout_locked_body: 'இந்த ஆர்டரை முடிக்கும் போது பேரம் பேசும் அரட்டையை மூடிவிட்டேன். ஏதாவது வாங்கிய பிறகு மீண்டும் வாருங்கள்; புதிய ஒப்பந்தத்துடன் இங்கே இருப்பேன்.',
    last_bought: 'கடைசியாக வாங்கியது: {product}, {price}, {date}.',
    continue_checkout: 'செக்ஆவுட் தொடருங்கள்',
    dealAgreedAt: '{price}க்கு ஒப்பந்தம் உறுதி',
  },
  te: {
    farewell_friendly: 'అర్థమైంది స్నేహితుడా, తలుపు ఎప్పుడూ తెరిచే ఉంది. మనసు మారితే చెప్పండి. జాగ్రత్త!',
    farewell_strict: 'అర్థమైంది. ఈ చర్చ ముగింపుకు వచ్చింది. ఎప్పుడైనా కొత్త సెషన్ ప్రారంభించవచ్చు.',
    farewell_playful: 'ఓహ్, నిజంగా? ఫర్వాలేదు, ఎలాంటి కసరత్తు లేదు! మనసొచ్చినప్పుడు రండి',
    attempts_exhausted: 'క్షమించండి, ఈ ఉత్పత్తికి మీ ప్రయత్నాలు అయిపోయాయి. తర్వాత సారి తప్పకుండా!',
    terminal_accepted: 'ఈ ఒప్పందం పూర్తయింది! మీ డిస్కౌంట్ కోడ్ సిద్ధంగా ఉంది. వేరే ఉత్పత్తి కావాలంటే కొత్త సెషన్ ప్రారంభించండి.',
    terminal_rejected: 'ఈ చర్చ ముగిసింది. వేరే ఉత్పత్తి కోసం కొత్త సెషన్ ప్రారంభించవచ్చు.',
    terminal_expired: 'ఈ సెషన్ గడువు ముగిసింది. ఆసక్తి ఉంటే కొత్తది ప్రారంభించండి.',
    terminal_abandoned: 'ఈ సెషన్ విడిచిపెట్టబడింది. దయచేసి కొత్తది ప్రారంభించండి.',
    opt_out: 'మీరు AI ధర నుండి తప్పుకున్నారు. మీరు నిర్ణీత ధరకు కొనవచ్చు.',
    human_support: 'నేను స్వయంచాలక ధర చర్చను ఆపేశాను. సహాయం కోసం దుకాణ మద్దతు బృందాన్ని సంప్రదించండి.',
    negotiate: 'ధర చర్చించండి',
    dealTitle: 'ఒప్పందం చేద్దాం',
    skip: 'వదిలేయండి — పూర్తి ధరకు కొనండి →',
    aiPowered: 'AI ఆధారిత చర్చ',
    attemptsLeft: '{n} మిగిలి ఉన్నాయి',
    connecting: 'కనెక్ట్ అవుతోంది...',
    assistant: 'సహాయకుడు',
    notice: 'గమనిక',
    offered: 'ఆఫర్:',
    typeOffer: 'మీ ధరను టైప్ చేయండి...',
    typeMessage: 'ఈ ఉత్పత్తి గురించి అడగండి లేదా ఆఫర్ పంపండి…',
    askProduct: 'ఈ ఉత్పత్తి గురించి చెప్పండి',
    online: 'ఆన్లైన్',
    sessionEnded: 'సెషన్ ముగిసింది',
    acceptDeal: 'ఒప్పందం ఆమోదించి కోడ్ పొందండి',
    dealComplete: '✓ ఒప్పందం పూర్తయింది',
    youSaved: 'మీరు ఆదా చేసినది {x}!',
    newPrice: 'కొత్త ధర:',
    copy: 'కాపీ',
    codeApply: 'కోడ్ చెకౌట్ వద్ద స్వయంచాలకంగా వర్తిస్తుంది.',
    bestOffer: 'ఉత్తమ ఆఫర్',
    bestOfferPrompt: 'ఇది చాలా ఎక్కువ — మీ ఉత్తమ ఆఫర్ ఏమిటి?',
    walkout: 'వెళ్లిపో',
    walkoutPrompt: 'ఇదే చివరి ధర అయితే నేను వెళ్లిపోతాను.',
    whatIncluded: 'ఏమేమి చేర్చబడ్డాయి?',
    whatIncludedPrompt: 'ఈ ధరలో ఏమేమి లభిస్తాయి?',
    optOutMsg: 'ఫర్వాలేదు — మీరు నిర్ణీత ధరకు కొనవచ్చు. మీరు AI ధర నుండి తప్పుకున్నారు.',
    triggerLabel: 'ధర చర్చించండి',
    triggerSub: 'ధర కొంచెం ఎక్కువగా ఉందా? మెరుగైన ధర అడగండి.',
    saveNow: 'ఇప్పుడే ఆదా చేయండి',
    discountHint: 'తక్షణ డీల్ పొందండి',
    welcomeBack: 'మళ్ళీ స్వాగతం!',
    greatDeal: 'మీకు గొప్ప డీల్ వచ్చింది!',
    dealWarmClose: 'మీతో బేరమాడటం ఆనందంగా ఉంది — ధన్యవాదాలు! కోడ్ వాడి ఆనందించండి!',
    dealRejected: 'ఈసారి డీల్ జరగలేదు. జాబితా ధర అలాగే ఉంటుంది — తలుపు ఎప్పుడూ తెరిచే ఉంటుంది. మళ్లీ రండి!',
    tabChat: 'చాట్',
    tabDeal: 'డీల్',
    offersRemaining: '{n} ఆఫర్లు మిగిలి ఉన్నాయి',
    expiresIn: '{n}లో మూసివేయబడుతుంది',
    sendOffer: 'ఆఫర్ పంపండి',
    send: 'పంపండి',
    addToCart: 'కార్ట్లో చేర్చండి',
    alternativesTitle: 'మీ కోసం ప్రత్యామ్నాయాలు',
    viewProduct: 'ఉత్పత్తి చూడండి',
    overBudget: 'బడ్జెట్ కంటే ఎక్కువ',
    onSale: 'అమ్మకంలో',
    alternativesPrompt: 'ఇతర ఆప్షన్లు చూపించు',
    offerEnded: 'ఈ ఆఫర్ విండో ముగిసింది.',
    checking: 'ఏం చేయగలనో చూద్దాం…',
    tryAgain: 'క్షమించండి, ఇప్పుడు తనిఖీ చేయలేకపోయాను. మళ్ళీ ప్రయత్నిద్దాం.',
    bundle_redirect: 'పర్వాలేదు! ప్రతి వస్తువుకి దాని స్వంత ఒప్పందం ఉంటుంది. ప్రతిదానికి ఉత్తమ ఒప్పందం చూపిస్తాను — ప్రత్యామ్నాయాలను విడివిడిగా బేరమాడవచ్చు. ఈ వస్తువు ఒప్పందం తెరిచి ఉంటుంది.',
    bundle_coupon_redirect: 'మంచి వార్త — దీనిని మరో కూపన్తో కలపలేను, కానీ ఉత్తమ వస్తువు ధరనే చూపిస్తాను.',
    clarify_offer_basis: 'ఒక చిన్న ధృవీకరణ: ఈ ధర ఒక్క వస్తువుకా లేదా అన్ని యూనిట్ల మొత్తమా? తప్పు మొత్తం చెప్పాలని లేదు.',
    value_budget_clarification: 'అర్థమైంది! ధర గురించి మాట్లాడే ముందు, {product} మీరు కోరుకున్న ఫలితాలను ఇస్తుందా అనే దానిపైనా, లేదా {price} మీ బడ్జెట్ కంటే కొంచెం ఎక్కువగా ఉందా అనే దానిపైనా మీ ఆందోళన ఎక్కువగా ఉందా?',
    value_clarification_value_reply: 'అర్థమైంది - ముందు విలువను చూద్దాం. {product} కోసం నా వద్ద ఉన్న ధృవీకరించిన వివరం: {fact}.',
    value_clarification_no_fact: 'అర్థమైంది - {product} కోసం జాబితా కన్నా వేరే ధృవీకరించిన వివరాలు నా వద్ద లేవు; నేను కొత్తగా ఏదీ చెప్పను.',
    bargainTitle: 'మాతో బేరం చేయండి',
    makeOffer: 'ఆఫర్ ఇవ్వండి',
    makeOfferSub: 'ఈ ఉత్పత్తికి ఆఫర్ ఇవ్వండి',
    youOffered: 'మీ ఆఫర్',
    counterOffer: 'ప్రతిఆఫర్',
    finalOffer: 'చివరి ఆఫర్',
    acceptOffer: 'ఆఫర్ అంగీకరించండి',
    yourFinalPrice: 'మీ తుది ధర',
    startNew: 'కొత్త చర్చ ప్రారంభించండి',
    checkOfferError: 'మీ ఆఫర్ తనిఖీ చేస్తుండగా ఏదో తప్పు జరిగింది.',
    expiredSession: 'ఈ ఆఫర్ సెషన్ గడువు ముగిసింది.',
    negotiationEnded: 'ఈ బేరం ముగిసింది.',
    privateNote: 'వ్యక్తిగతం · స్పామ్ లేదు · మీరు మాట్లాడుతున్నప్పుడు మీ ధర సురక్షితం',
    minimise: 'చాట్ చిన్నది చేయండి',
    roundOf: 'రౌండ్ {n} / {m}',
    lastRound: 'చివరి రౌండ్',
    priceProgress: 'ఇప్పటివరకు ఉత్తమ ధర',
    bestSoFar: 'ఉత్తమం:',
    railLabel: '{from} నుండి {to} వరకు',
    priceHeld: 'మాట్లాడుతున్నప్పుడు మీ ధర రాఖబడుతుంది',
    shopkeeperOnline: 'దుకాణాదారు ఆన్‌లైన్',
    shippingCost: 'షిప్పింగ్',
    orderTotal: 'మొత్తం',
    freeShipping: 'ఉచిత షిప్పింగ్',
    dealAgreed: 'డీల్ ఖరారైంది',
    dealClosed: 'డీల్ ముగిసింది',
    dealAtGlance: 'డీల్ ఒక చూపులో',
    yourNegotiation: 'మీ చర్చ',
    todaysGoal: 'నేటి లక్ష్యం',
    goalCloses: '{time}కి మూసివేయబడుతుంది',
    thisStoreRuns: 'ఈ దుకాణం నడుపుతోంది: {persona}',
    jumpToLatest: 'తాజాదానికి వెళ్లు ({n})',
    dismiss: 'తీసివేయి',
    close: 'మూసివేయి',
    thisItem: 'ఈ వస్తువు',
    viewPlans: 'ప్లాన్లు మరియు పరిమితులు చూడండి',
    final_code_offer: 'నేను చేయగలిగినది ఇదే చివరి — ఇదిగో {price} కోసం నిజమైన one-time కోడ్: {code}. వేచి ఉండాలనుకుంటే అది కూడా సరే; నిర్ణయం మీదే.',
    checkout_locked_title: 'మీ చెకౌట్ తెరుచుకుంది',
    checkout_locked_body: 'ఈ ఆర్డర్ పూర్తయ్యేవరకు బేరం చాట్ మూసివేశాను. ఏదైనా కొన్న తర్వాత తిరిగి రండి; కొత్త డీల్ తో ఇక్కడే ఉంటాను.',
    last_bought: 'చివరిగా కొన్నది: {product}, {price}, {date}.',
    continue_checkout: 'చెకౌట్ కొనసాగించండి',
    dealAgreedAt: '{price}కి డీల్ ఖరారైంది',
  },
  bn: {
    farewell_friendly: 'বুঝেছি বন্ধু, দরজা সবসময় খোলা। মন বদলালে জানিয়ে দিও। ভালো থেকো!',
    farewell_strict: 'বুঝেছি। এই আলোচনা এখানেই শেষ। যে কোনো সময় নতুন সেশন শুরু করতে পারেন।',
    farewell_playful: 'ওহ, সত্যিই? কোনো সমস্যা নেই, কোনো অভিমান নেই! মন চাইলে আসবেন',
    attempts_exhausted: 'দুঃখিত, এই পণ্যের জন্য আপনার সব চেষ্টা শেষ হয়ে গেছে। পরের বার নিশ্চয়ই!',
    terminal_accepted: 'এই দরদাম শেষ! আপনার ডিসকাউন্ট কোড রেডি। অন্য পণ্য চাইলে নতুন সেশন শুরু করুন।',
    terminal_rejected: 'এই দরদাম শেষ হয়েছে। অন্য পণ্যের জন্য নতুন সেশন শুরু করতে পারেন।',
    terminal_expired: 'এই সেশনের মেয়াদ শেষ। আগ্রহ থাকলে নতুন শুরু করুন।',
    terminal_abandoned: 'এই সেশন বাতিল হয়েছে। অনুগ্রহ করে নতুন শুরু করুন।',
    opt_out: 'আপনি AI মূল্যধারণ থেকে অপ্ট-আউট করেছেন। আপনি নিয়মিত দামে কিনতে পারেন।',
    human_support: 'আমি স্বয়ংক্রিয় দাম-আলোচনা বন্ধ করে দিয়েছি। সাহায্যের জন্য দোকানের সহায়তা দলের সাথে যোগাযোগ করুন।',
    negotiate: 'দরদাম করুন',
    dealTitle: 'চলো দর করে ফেলি',
    skip: 'বাদ দিন — পূর্ণ দামে কিনুন →',
    aiPowered: 'AI চালিত দরদাম',
    attemptsLeft: '{n} বাকি',
    connecting: 'সংযোগ হচ্ছে...',
    assistant: 'সহায়ক',
    notice: 'বিজ্ঞপ্তি',
    offered: 'অফার:',
    typeOffer: 'আপনার দাম লিখুন...',
    typeMessage: 'এই পণ্য সম্পর্কে জিজ্ঞাসা করুন বা অফার পাঠান…',
    askProduct: 'এই পণ্য সম্পর্কে বলুন',
    online: 'অনলাইন',
    sessionEnded: 'সেশন শেষ',
    acceptDeal: 'দর মেনে কোড নিন',
    dealComplete: '✓ দর চূড়ান্ত',
    youSaved: 'আপনি বাঁচালেন {x}!',
    newPrice: 'নতুন দাম:',
    copy: 'কপি',
    codeApply: 'চেকআউটে কোড স্বয়ংক্রিয়ভাবে প্রয়োগ হবে।',
    bestOffer: 'সেরা অফার',
    bestOfferPrompt: 'এটা বেশি — আপনার সেরা অফার কী?',
    walkout: 'চলে যান',
    walkoutPrompt: 'এটাই যদি সর্বশেষ দাম হয়, আমি চলে যাব।',
    whatIncluded: 'কী কী অন্তর্ভুক্ত?',
    whatIncludedPrompt: 'এই দামে কী কী পাওয়া যায়?',
    optOutMsg: 'সমস্যা নেই — আপনি নিয়মিত দামে কিনতে পারেন। আপনি AI মূল্যধারণ থেকে অপ্ট-আউট করেছেন।',
    triggerLabel: 'দরদাম করুন',
    triggerSub: 'দাম একটু বেশি মনে হচ্ছে? ভালো দাম চান।',
    saveNow: 'এখনই বাঁচান',
    discountHint: 'তাৎক্ষণিক ডিল পান',
    welcomeBack: 'আবারও স্বাগতম!',
    greatDeal: 'আপনি দুর্দান্ত ডিল পেয়েছেন!',
    dealWarmClose: 'আপনার সঙ্গে দরদাম করে খুব ভালো লাগল — ধন্যবাদ! কোড লাগিয়ে উপভোগ করুন!',
    dealRejected: 'এবারের মতো ডিল হয়নি। তালিকাভুক্ত দামই থাকবে — আর দরজা সবসময় খোলা। আবার আসুন!',
    tabChat: 'আলাপ',
    tabDeal: 'ডিল',
    offersRemaining: '{n}টি অফার বাকি',
    expiresIn: '{n} এর মধ্যে বন্ধ হবে',
    sendOffer: 'অফার পাঠান',
    send: 'পাঠান',
    addToCart: 'কার্টে যোগ করুন',
    alternativesTitle: 'আপনার জন্য বিকল্প',
    viewProduct: 'পণ্য দেখুন',
    overBudget: 'বাজেটের বেশি',
    onSale: 'অফারে',
    alternativesPrompt: 'অন্য বিকল্প দেখান',
    offerEnded: 'এই অফার উইন্ডো শেষ হয়ে গেছে।',
    checking: 'আমি কী করতে পারি দেখছি…',
    tryAgain: 'দুঃখিত, এখনই চেক করতে পারিনি। আবার চেষ্টা করা যাক।',
    bundle_redirect: 'কোনো সমস্যা নেই! প্রতিটি পণ্যের নিজস্ব আলাদা ডিল থাকে। প্রতিটির জন্য সেরা অফার দেখাই — বিকল্পগুলো আলাদাভাবে দরদাম করতে পারবেন। এই পণ্যটির ডিল খোলাই থাকবে।',
    bundle_coupon_redirect: 'ভালো খবর — আমি এটা অন্য কুপন-এর সাথে যোগ করতে পারব না, তবে সেরা পণ্যভিত্তিক দাম দেখাব।',
    clarify_offer_basis: 'একটু নিশ্চিত করে নিই: এই দামটি প্রতিটি পণ্যের না সব ইউনিটের মোট? ভুল অঙ্ক বলতে চাই না।',
    value_budget_clarification: 'বুঝেছি! দাম নিয়ে কথা বলার আগে, আপনার উদ্বেগ কি {product} আপনি চান এমন ফলাফল দেবে কিনা নিয়ে, নাকি {price} আপনার বাজেটের চেয়ে কিছুটা বেশি কিনা নিয়ে?',
    value_clarification_value_reply: 'বুঝেছি - আগে মূল্য দেখি। {product} জন্য আমার কাছে যাচাই করা তথ্য: {fact}.',
    value_clarification_no_fact: 'বুঝেছি - {product} জন্য তালিকার বাইরে আমার কাছে যাচাই করা আর তথ্য নেই; আমি কিছু বানাব না।',
    bargainTitle: 'আমাদের সঙ্গে দরদাম করুন',
    makeOffer: 'অফার করুন',
    makeOfferSub: 'এই পণ্যটির জন্য অফার করুন',
    youOffered: 'আপনার অফার',
    counterOffer: 'পাল্টা অফার',
    finalOffer: 'সর্বশেষ অফার',
    acceptOffer: 'অফার গ্রহণ করুন',
    yourFinalPrice: 'আপনার চূড়ান্ত দাম',
    startNew: 'নতুন দরকষাকষি শুরু করুন',
    checkOfferError: 'আপনার অফার যাচাই করতে গিয়ে কিছু ভুল হয়েছে।',
    expiredSession: 'এই অফার সেশন শেষ হয়ে গেছে।',
    negotiationEnded: 'এই দরকষাকষি শেষ হয়েছে।',
    privateNote: 'ব্যক্তিগত · কোনো স্প্যাম নয় · আপনি চ্যাট করার সময় আপনার দাম সুরক্ষিত থাকে',
    minimise: 'চ্যাট ছোট করুন',
    roundOf: 'রাউন্ড {n} / {m}',
    lastRound: 'শেষ রাউন্ড',
    priceProgress: 'এ পর্যন্ত সেরা দাম',
    bestSoFar: 'সেরা:',
    railLabel: '{from} থেকে {to}',
    priceHeld: 'কথা বলার সময় আপনার দাম ধরে রাখা হয়',
    shopkeeperOnline: 'দোকানি অনলাইন',
    shippingCost: 'শিপিং',
    orderTotal: 'মোট',
    freeShipping: 'ফ্রি শিপিং',
    dealAgreed: 'ডিল চূড়ান্ত',
    dealClosed: 'ডিল বন্ধ',
    dealAtGlance: 'ডিল এক নজরে',
    yourNegotiation: 'আপনার আলোচনা',
    todaysGoal: 'আজকের লক্ষ্য',
    goalCloses: '{time} বন্ধ হবে',
    thisStoreRuns: 'এই দোকান চালাচ্ছে: {persona}',
    jumpToLatest: 'সর্বশেষে যান ({n})',
    dismiss: 'সরান',
    close: 'বন্ধ করুন',
    thisItem: 'এই পণ্য',
    viewPlans: 'প্ল্যান ও সীমা দেখুন',
    final_code_offer: 'আমি শেষ যা করতে পারি এটি — এখানে {price} এর জন্য একটি বাস্তব one-time কোড: {code}। আপনি অপেক্ষা করতে চাইলে তাও সম্পূর্ণ ঠিক; সিদ্ধান্ত আপনার।',
    checkout_locked_title: 'আপনার চেকআউট খুলে গেছে',
    checkout_locked_body: 'এই অর্ডার শেষ করার সময় আমি দর কষাকষি চ্যাট বন্ধ করে দিয়েছি। কিছু কেনার পর আবার আসুন; নতুন ডিল নিয়ে এখানেই থাকব।',
    last_bought: 'সবশেষ কেনা: {product}, {price}, {date}।',
    continue_checkout: 'চেকআউট চালিয়ে যান',
    dealAgreedAt: '{price} এ ডিল চূড়ান্ত',
  },
  mr: {
    farewell_friendly: 'समजलो मित्रा, दार नेहमी उघडे आहे. मन बदललं तर सांग. काळजी घ्या!',
    farewell_strict: 'समजलो. ही सौदेबाजी संपली. कधीही नवीन सत्र सुरू करू शकता.',
    farewell_playful: 'अरे, खरंच? काही हरकत नाही, मनात काही नाही! मन आलं तर या',
    attempts_exhausted: 'क्षमस्व, या वस्तूसाठी तुमचे सर्व प्रयत्न संपले. पुढच्या वेळी नक्की!',
    terminal_accepted: 'हा सौदा झाला! तुमचा सूट कोड तयार आहे. दुसरी वस्तू हवी असल्यास नवीन सत्र सुरू करा.',
    terminal_rejected: 'ही सौदेबाजी संपली. दुसऱ्या वस्तूसाठी नवीन सत्र सुरू करा.',
    terminal_expired: 'हे सत्र संपले. स्वारस्य असेल तर नवीन सुरू करा.',
    terminal_abandoned: 'हे सत्र रद्द झाले. कृपया नवीन सुरू करा.',
    opt_out: 'तुम्ही AI किंमतीतून बाहेर पडलात. तुम्ही नियमित किमतीत खरेदी करू शकता.',
    human_support: 'मी स्वयंचलित किंमत-वाटाघाटी थांबवली आहे. मदतीसाठी दुकानाच्या सपोर्ट टीमशी संपर्क करा.',
    negotiate: 'भाव मोल करा',
    dealTitle: 'चला सौदा करूया',
    skip: 'वगळा — पूर्ण किमतीत खरेदी करा →',
    aiPowered: 'AI-आधारित सौदेबाजी',
    attemptsLeft: '{n} शिल्लक',
    connecting: 'कनेक्ट होत आहे...',
    assistant: 'सहाय्यक',
    notice: 'सूचना',
    offered: 'ऑफर:',
    typeOffer: 'तुमचा भाव लिहा...',
    typeMessage: 'या उत्पादाबद्दल विचारा किंवा ऑफर पाठवा…',
    askProduct: 'या उत्पादाबद्दल सांगा',
    online: 'ऑनलाइन',
    sessionEnded: 'सत्र संपले',
    acceptDeal: 'सौदा स्वीकारा आणि कोड मिळवा',
    dealComplete: '✓ सौदा पूर्ण',
    youSaved: 'तुम्ही वाचवले {x}!',
    newPrice: 'नवीन किंमत:',
    copy: 'कॉपी',
    codeApply: 'कोड चेकआउटवर आपोआप लागू होईल.',
    bestOffer: 'सर्वोत्तम ऑफर',
    bestOfferPrompt: 'हे जास्त आहे — तुमचा सर्वोत्तम ऑफर काय?',
    walkout: 'निघून जा',
    walkoutPrompt: 'हीच अंतिम किंमत असेल तर मी निघून जाईन.',
    whatIncluded: 'काय-काय समाविष्ट आहे?',
    whatIncludedPrompt: 'या किंमतीत काय-काय मिळते?',
    optOutMsg: 'हरकत नाही — तुम्ही नियमित किमतीत खरेदी करू शकता. तुम्ही AI किंमतीतून बाहेर पडलात.',
    triggerLabel: 'भाव मोल करा',
    triggerSub: 'किंमत थोडी जास्त वाटते आहे? चांगली किंमत विचारा.',
    saveNow: 'आता वाचवा',
    discountHint: 'तात्काळ डील मिळवा',
    welcomeBack: 'पुन्हा स्वागत!',
    greatDeal: 'तुम्हाला छान डील मिळाली!',
    dealWarmClose: 'तुमच्याशी मोलभाव करून आनंद झाला — धन्यवाद! कोड लावा आणि आनंद घ्या!',
    dealRejected: 'यावेळी डील जमली नाही. सूचीबद्ध किंमत कायम राहील — आणि दरवाजा नेहमी खुला आहे. पुन्हा या!',
    tabChat: 'गप्पा',
    tabDeal: 'डील',
    offersRemaining: '{n} ऑफर शिल्लक',
    expiresIn: '{n} मध्ये बंद होईल',
    sendOffer: 'ऑफर पाठवा',
    send: 'पाठवा',
    addToCart: 'कार्टमध्ये घाला',
    alternativesTitle: 'तुमच्यासाठी पर्याय',
    viewProduct: 'उत्पादन पहा',
    overBudget: 'बजेटच्या वर',
    onSale: 'सूटवर',
    alternativesPrompt: 'इतर पर्याय दाखवा',
    offerEnded: 'ही ऑफर विंडो संपली आहे.',
    checking: 'काय करू शकतो ते पाहतो…',
    tryAgain: 'क्षमस्व, आत्ता तपासू शकलो नाही. पुन्हा प्रयत्न करूया.',
    bundle_redirect: 'हरकत नाही! प्रत्येक वस्तूची स्वतंत्र डील असते. प्रत्येकासाठी सर्वोत्तम ऑफर दाखवतो — पर्यायांशी वेगवेगळ्या किमतीत सौदेबाजी करू शकता. या वस्तूची डील उघडी राहील.',
    bundle_coupon_redirect: 'चांगली बातमी — मी दुसऱ्या कूपनसह हे जोडू शकत नाही, पण सर्वोत्तम प्रति-वस्तू किंमत नक्की दाखवतो.',
    clarify_offer_basis: 'एक छोटी खात्री: ही किंमत प्रत्येक वस्तूची आहे की सर्व युनिट्सची एकूण? चुकीची रक्कम सांगू इच्छित नाही.',
    value_budget_clarification: 'समजले! किंमतीबद्दल बोलण्यापूर्वी, तुमची चिंता जास्त {product} तुम्हाला हवे तसे निकाल देईल की नाही याबद्दल आहे, की {price} तुमच्या बजेटपेक्षा थोडे जास्त आहे याबद्दल आहे?',
    value_clarification_value_reply: 'समजले - आधी मूल्य पाहू. {product} साठी माझ्याकडे असलेली पडताळलेली माहिती: {fact}.',
    value_clarification_no_fact: 'समजले - {product} साठी यादी व्यतिरिक्त माझ्याकडे पडताळलेली अतिरिक्त माहिती नाही; मी काहीही नवे सांगणार नाही.',
    bargainTitle: 'आमच्याशी वाटाघाट करा',
    makeOffer: 'ऑफर करा',
    makeOfferSub: 'या उत्पादनासाठी ऑफर द्या',
    youOffered: 'तुमचा ऑफर',
    counterOffer: 'प्रत्युत्तर ऑफर',
    finalOffer: 'अंतिम ऑफर',
    acceptOffer: 'ऑफर मान्य करा',
    yourFinalPrice: 'तुमची अंतिम किंमत',
    startNew: 'नवीन वाटाघाट सुरू करा',
    checkOfferError: 'तुमचा ऑफर तपासताना काहीतरी चूक झाली.',
    expiredSession: 'हा ऑफर सत्र संपला आहे.',
    negotiationEnded: 'ही वाटाघाट संपली आहे.',
    privateNote: 'खाजगी · स्पॅम नाही · तुम्ही चॅट करत असताना तुमची किंमत राखून ठेवली जाते',
    minimise: 'चॅट लहान करा',
    roundOf: 'फेरी {n} / {m}',
    lastRound: 'शेवटची फेरी',
    priceProgress: 'आतापर्यंतची सर्वोत्तम किंमत',
    bestSoFar: 'सर्वोत्तम:',
    railLabel: '{from} पासून {to} पर्यंत',
    priceHeld: 'बातचीतदरम्यान तुमची किंमत सुरक्षित राहते',
    shopkeeperOnline: 'दुकानदार ऑनलाइन',
    shippingCost: 'शिपिंग',
    orderTotal: 'एकूण',
    freeShipping: 'मोफत शिपिंग',
    dealAgreed: 'सौदा झाला',
    dealClosed: 'सौदा बंद',
    dealAtGlance: 'सौदा एका दृष्टीक्षेपात',
    yourNegotiation: 'तुमची चर्चा',
    todaysGoal: 'आजचे उद्धिष्ट',
    goalCloses: '{time} ला बंद होईल',
    thisStoreRuns: 'हे दुकान चालवते: {persona}',
    jumpToLatest: 'नवीनतमकडे जा ({n})',
    dismiss: 'काढा',
    close: 'बंद करा',
    thisItem: 'ही वस्तू',
    viewPlans: 'प्लान व मर्यादा पहा',
    final_code_offer: 'मी करू शकतो ते हे शेवटचे — इथे {price} साठी खरा one-time कोड आहे: {code}. तुम्ही थांबू इच्छित असाल तर तेही fully ठीक आहे; निर्णय तुमचा आहे.',
    checkout_locked_title: 'तुमचा चेकआउट उघडला आहे',
    checkout_locked_body: 'हा ऑर्डर पूर्ण करताना मी बार्गेनिंग चॅट बंद केली आहे. काहीतरी खरेदी केल्यावर परता या; नवीन डिलसह मी येथेच असेन.',
    last_bought: 'शेवटची खरेदी: {product}, {price}, {date}.',
    continue_checkout: 'चेकआउट सुरू ठेवा',
    dealAgreedAt: '{price} ला सौदा झाला',
  },
  gu: {
    farewell_friendly: 'સમજ્યો મિત્ર, દરવાજો હંમેશા ખુલ્લો છે. મન બદલાય તો કહેજે. કાળજી રાખજો!',
    farewell_strict: 'સમજ્યો. આ સોદાબાજી અહીં સમાપ્ત. કોઈ પણ સમયે નવું સત્ર શરૂ કરી શકો છો.',
    farewell_playful: 'ઓહ, ખરેખર? કોઈ સમસ્યા નથી, કોઈ ફરિયાદ નથી! મન થાય તો આવજો',
    attempts_exhausted: 'માફ કરશો, આ વસ્તુ માટે તમારા બધા પ્રયત્નો પૂરા થયા. આગલી વખતે ચોક્કસ!',
    terminal_accepted: 'આ સોદો થઈ ગયો! તમારો ડિસ્કાઉન્ટ કોડ તૈયાર છે. બીજું ઉત્પાદન જોઈએ તો નવું સત્ર શરૂ કરો.',
    terminal_rejected: 'આ સોદાબાજી પૂરી થઈ. બીજા ઉત્પાદન માટે નવું સત્ર શરૂ કરી શકો છો.',
    terminal_expired: 'આ સત્ર સમાપ્ત થયું. રસ હોય તો નવું શરૂ કરો.',
    terminal_abandoned: 'આ સત્ર છોડી દેવામાં આવ્યું. કૃપા કરીને નવું શરૂ કરો.',
    opt_out: 'તમે AI કિંમત-નિર્ધારણમાંથી બહાર નીકળ્યા છો. તમે નિયમિત કિંમતે ખરીદી શકો છો.',
    human_support: 'મેં આપોઆપ કિંમત-વાટાઘાટ બંધ કરી દીધી છે. મદદ માટે દુકાનની સપોર્ટ ટીમનો સંપર્ક કરો.',
    negotiate: 'ભાવ મોલ કરો',
    dealTitle: 'ચાલો સોદો કરીએ',
    skip: 'છોડો — સંપૂર્ણ કિંમતે ખરીદો →',
    aiPowered: 'AI-સંચાલિત સોદાબાજી',
    attemptsLeft: '{n} બાકી',
    connecting: 'કનેક્ટ થાય છે...',
    assistant: 'સહાયક',
    notice: 'સૂચના',
    offered: 'ઓફર:',
    typeOffer: 'તમારો ભાવ લખો...',
    typeMessage: 'આ ઉત્પાદન વિશે પૂછો અથવા ઑફર મોકલો…',
    askProduct: 'આ ઉત્પાદન વિશે જણાવો',
    online: 'ઑનલાઇન',
    sessionEnded: 'સત્ર સમાપ્ત',
    acceptDeal: 'સોદો સ્વીકારો અને કોડ મેળવો',
    dealComplete: '✓ સોદો પૂર્ણ',
    youSaved: 'તમે બચાવ્યા {x}!',
    newPrice: 'નવી કિંમત:',
    copy: 'કૉપિ',
    codeApply: 'કોડ ચેકઆઉટ પર આપમેળે લાગુ થશે.',
    bestOffer: 'શ્રેષ્ઠ ઓફર',
    bestOfferPrompt: 'આ વધુ છે — તમારી શ્રેષ્ઠ ઓફર શું છે?',
    walkout: 'જતાં રહો',
    walkoutPrompt: 'આ જ અંતિમ કિંમત હોય તો હું જતો રહીશ.',
    whatIncluded: 'શું-શું સામેલ છે?',
    whatIncludedPrompt: 'આ કિંમતમાં શું-શું મળે છે?',
    optOutMsg: 'કોઈ સમસ્યા નહીં — તમે નિયમિત કિંમતે ખરીદી શકો છો. તમે AI કિંમત-નિર્ધારણમાંથી બહાર નીકળ્યા છો.',
    triggerLabel: 'ભાવ મોલ કરો',
    triggerSub: 'કિંમત થોડી વધારે લાગે છે? વધુ સારી કિંમત પૂછો.',
    saveNow: 'હમણાં બચાવો',
    discountHint: 'ઝટપટ ડીલ મેળવો',
    welcomeBack: 'ફરી સ્વાગત!',
    greatDeal: 'તમને સરસ ડીલ મળી!',
    dealWarmClose: 'તમારી સાથે ભાવ મોલ કરીને આનંદ થયો — આભાર! કોડ લગાવો અને આનંદ લો!',
    dealRejected: 'આ વખતે ડીલ ન બની. યાદીમાં ભાવ એ જ રહેશે — અને બારણું હંમેશા ખુલ્લું છે. ફરી આવો!',
    tabChat: 'ચેટ',
    tabDeal: 'ડીલ',
    offersRemaining: '{n} ઑફર બાકી',
    expiresIn: '{n} માં બંધ થશે',
    sendOffer: 'ઑફર મોકલો',
    send: 'મોકલો',
    addToCart: 'કાર્ટમાં ઉમેરો',
    alternativesTitle: 'તમારા માટે વિકલ્પો',
    viewProduct: 'પ્રોડક્ટ જુઓ',
    overBudget: 'બજેટ ઉપર',
    onSale: 'ઑફર પર',
    alternativesPrompt: 'બીજા વિકલ્પો બતાવો',
    offerEnded: 'આ ઑફર વિન્ડો સમાપ્ત થાય છે.',
    checking: 'શું કરી શકું તે જોઉં છું…',
    tryAgain: 'માફ કરશો, હમણાં ચકાસી શક્યા નહીં. ફરી પ્રયત્ન કરીએ.',
    bundle_redirect: 'કોઈ વાંધો નહીં! દરેક વસ્તુની પોતાની અલગ ડીલ હોય છે. દરેક માટે શ્રેષ્ઠ ઓફર બતાવું છું — વિકલ્પો સાથે અલગ-અલગ કિંમતે મોલભાવ કરી શકો છો. આ વસ્તુની ડીલ ખુલ્લી જ રહેશે.',
    bundle_coupon_redirect: 'સારા સમાચાર — હું આને બીજા કૂપન સાથે જોડી શકતો નથી, પણ શ્રેષ્ઠ પ્રતિ-વસ્તુ કિંમત જરૂર બતાવીશ.',
    clarify_offer_basis: 'એક નાની ખાતરી: આ કિંમત દરેક વસ્તુની છે કે બધા એકમોની કુલ? ખોટી રકમ કહેવી નથી.',
    value_budget_clarification: 'સમજાયું! કિંમત વિશે વાત કરતા પહેલા, તમારી ચિંતા વધારે {product} તમને જોઈતા પરિણામ આપે છે કે કેમ તેના વિશે છે, કે {price} તમારા બજેટ કરતા થોડું વધારે છે કે કેમ તેના વિશે છે?',
    value_clarification_value_reply: 'સમજાયું - પહેલા મૂલ્ય જોઈએ. {product} માટે મારી પાસે ચકાસાયેલી માહિતી: {fact}.',
    value_clarification_no_fact: 'સમજાયું - {product} માટે સૂચિ ઉપરાંત મારી પાસે ચકાસાયેલી વધારાની માહિતી નથી; હું કંઈ નવું નહીં કહું.',
    bargainTitle: 'અમારી સાથે સોદાબાજી કરો',
    makeOffer: 'ઑફર કરો',
    makeOfferSub: 'આ ઉત્પાદન માટે ઑફર આપો',
    youOffered: 'તમારો ઑફર',
    counterOffer: 'જવાબી ઑફર',
    finalOffer: 'અંતિમ ઑફર',
    acceptOffer: 'ઑફર સ્વીકારો',
    yourFinalPrice: 'તમારી અંતિમ કિંમત',
    startNew: 'નવી સોદાબાજી શરૂ કરો',
    checkOfferError: 'તમારો ઑફર તપાસતી વખતે કંઈક ખોટું થયું.',
    expiredSession: 'આ ઑફર સત્ર સમાપ્ત થઈ ગયું છે.',
    negotiationEnded: 'આ સોદાબાજી સમાપ્ત થઈ ગઈ છે.',
    privateNote: 'ખાનગી · કોઈ સ્પામ નહીં · તમે ચેટ કરો ત્યારે તમારી કિંમત જળવાઈ રહે છે',
    minimise: 'ચેટ નાની કરો',
    roundOf: 'રાઉન્ડ {n} / {m}',
    lastRound: 'છેલ્લો રાઉન્ડ',
    priceProgress: 'અત્યાર સુધીની શ્રેષ્ઠ કિંમત',
    bestSoFar: 'શ્રેષ્ઠ:',
    railLabel: '{from} થી {to} સુધી',
    priceHeld: 'વાતચીત દરમિયાન તમારી કિંમત સુરક્ષિત રહે છે',
    shopkeeperOnline: 'દુકાનદાર ઓનલાઇન',
    shippingCost: 'શિપિંગ',
    orderTotal: 'કુલ',
    freeShipping: 'મફત શિપિંગ',
    dealAgreed: 'સોદો થઈ ગયો',
    dealClosed: 'સોદો બંધ',
    dealAtGlance: 'સોદો એક નજરે',
    yourNegotiation: 'તમારી વાતચીત',
    todaysGoal: 'આજનું લક્ષ્ય',
    goalCloses: '{time} વાગે બંધ થશે',
    thisStoreRuns: 'આ દુકાન ચલાવે છે: {persona}',
    jumpToLatest: 'નવીનતમ પર જાઓ ({n})',
    dismiss: 'દૂર કરો',
    close: 'બંધ કરો',
    thisItem: 'આ વસ્તુ',
    viewPlans: 'પ્લાન અને મર્યાદાઓ જુઓ',
    final_code_offer: 'હું કરી શકું તે છેલ્લી વાત આ છે — અહીં {price} માટે વાસ્તવિક one-time કોડ છે: {code}. તમે રાહ જોવા માંગો તો પણ સંપૂર્ણપણે ઠીક છે; નિર્ણય તમારો છે.',
    checkout_locked_title: 'તમારું ચેકઆઉટ ખુલી ગયું છે',
    checkout_locked_body: 'આ ઓર્ડર પૂરો કરતી વખતે મેં સોદાબાજી ચેટ બંધ કરી દીધી છે. કંઈક ખરીદ્યા પછી પાછા આવો; નવા સોદા સાથે હું અહીં જ રહીશ.',
    last_bought: 'છેલ્લી ખરીદી: {product}, {price}, {date}.',
    continue_checkout: 'ચેકઆઉટ ચાલુ રાખો',
    dealAgreedAt: '{price} પર સોદો થઈ ગયો',
  },
  pa: {
    farewell_friendly: 'ਸਮਝ ਗਿਆ ਮਿੱਤਰਾ, ਦਰਵਾਜ਼ਾ ਹਮੇਸ਼ਾ ਖੁੱਲ੍ਹਾ ਹੈ। ਮਨ ਬਦਲੇ ਤਾਂ ਦੱਸ ਦੇਣਾ। ਖ਼ਿਆਲ ਰੱਖੀਂ!',
    farewell_strict: 'ਸਮਝ ਗਿਆ। ਇਹ ਸੌਦੇਬਾਜ਼ੀ ਇੱਥੇ ਖ਼ਤਮ। ਤੁਸੀਂ ਕਦੇ ਵੀ ਨਵਾਂ ਸੈਸ਼ਨ ਸ਼ੁਰੂ ਕਰ ਸਕਦੇ ਹੋ।',
    farewell_playful: 'ਓ, ਸੱਚਮੁੱਚ? ਕੋਈ ਗੱਲ ਨਹੀਂ, ਕੋਈ ਗਿਲਾ ਨਹੀਂ! ਮਨ ਕੀਤਾ ਤਾਂ ਆ ਜਾਣਾ',
    attempts_exhausted: 'ਮਾਫ਼ ਕਰਨਾ, ਇਸ ਚੀਜ਼ ਲਈ ਤੁਹਾਡੇ ਸਾਰੇ ਯਤਨ ਖ਼ਤਮ ਹੋ ਗਏ। ਅਗਲੀ ਵਾਰ ਜ਼ਰੂਰ!',
    terminal_accepted: 'ਇਹ ਸੌਦਾ ਹੋ ਗਿਆ! ਤੁਹਾਡਾ ਡਿਸਕਾਊਂਟ ਕੋਡ ਤਿਆਰ ਹੈ। ਕੋਈ ਹੋਰ ਉਤਪਾਦ ਚਾਹੀਦਾ ਹੈ ਤਾਂ ਨਵਾਂ ਸੈਸ਼ਨ ਸ਼ੁਰੂ ਕਰੋ।',
    terminal_rejected: 'ਇਹ ਸੌਦੇਬਾਜ਼ੀ ਖ਼ਤਮ ਹੋ ਗਈ। ਕਿਸੇ ਹੋਰ ਉਤਪਾਦ ਲਈ ਨਵਾਂ ਸੈਸ਼ਨ ਸ਼ੁਰੂ ਕਰ ਸਕਦੇ ਹੋ।',
    terminal_expired: 'ਇਹ ਸੈਸ਼ਨ ਖ਼ਤਮ ਹੋ ਗਿਆ। ਦਿਲਚਸਪੀ ਹੋਵੇ ਤਾਂ ਨਵਾਂ ਸ਼ੁਰੂ ਕਰੋ।',
    terminal_abandoned: 'ਇਹ ਸੈਸ਼ਨ ਬੰਦ ਕਰ ਦਿੱਤਾ ਗਿਆ। ਕਿਰਪਾ ਕਰਕੇ ਨਵਾਂ ਸ਼ੁਰੂ ਕਰੋ।',
    opt_out: 'ਤੁਸੀਂ AI ਕੀਮਤ-ਨਿਰਧਾਰਨ ਤੋਂ ਬਾਹਰ ਹੋ ਗਏ। ਤੁਸੀਂ ਰੈਗੂਲਰ ਕੀਮਤ ’ਤੇ ਖਰੀਦ ਸਕਦੇ ਹੋ।',
    human_support: 'ਮੈਂ ਆਪਣੇ ਆਪ ਕੀਮਤ-ਗਲਬਾਤ ਰੋਕ ਦਿੱਤੀ ਹੈ। ਮਦਦ ਲਈ ਸਟੋਰ ਸਪੋਰਟ ਟੀਮ ਨਾਲ ਸੰਪਰਕ ਕਰੋ।',
    negotiate: 'ਭਾਅ ਮੁੱਲ ਕਰੋ',
    dealTitle: 'ਚੱਲੋ ਸੌਦਾ ਕਰੀਏ',
    skip: 'ਛੱਡੋ — ਪੂਰੀ ਕੀਮਤ ’ਤੇ ਖਰੀਦੋ →',
    aiPowered: 'AI-ਚਾਲਿਤ ਸੌਦੇਬਾਜ਼ੀ',
    attemptsLeft: '{n} ਬਾਕੀ',
    connecting: 'ਕਨੈਕਟ ਹੋ ਰਿਹਾ ਹੈ...',
    assistant: 'ਸਹਾਇਕ',
    notice: 'ਸੂਚਨਾ',
    offered: 'ਆਫਰ:',
    typeOffer: 'ਆਪਣਾ ਭਾਅ ਲਿਖੋ...',
    typeMessage: 'ਇਸ ਉਤਪਾਦ ਬਾਰੇ ਪੁੱਛੋ ਜਾਂ ਆਫਰ ਭੇਜੋ…',
    askProduct: 'ਇਸ ਉਤਪਾਦ ਬਾਰੇ ਦੱਸੋ',
    online: 'ਆਨਲਾਈਨ',
    sessionEnded: 'ਸੈਸ਼ਨ ਖ਼ਤਮ',
    acceptDeal: 'ਸੌਦਾ ਸਵੀਕਾਰ ਕਰੋ ਅਤੇ ਕੋਡ ਲਵੋ',
    dealComplete: '✓ ਸੌਦਾ ਪੂਰਾ',
    youSaved: 'ਤੁਸੀਂ ਬਚਾਏ {x}!',
    newPrice: 'ਨਵੀਂ ਕੀਮਤ:',
    copy: 'ਕਾਪੀ',
    codeApply: 'ਕੋਡ ਚੈੱਕਆਊਟ ’ਤੇ ਆਪਣੇ-ਆਪ ਲਾਗੂ ਹੋਵੇਗਾ।',
    bestOffer: 'ਵਧੀਆ ਆਫਰ',
    bestOfferPrompt: 'ਇਹ ਬਹੁਤ ਜ਼ਿਆਦਾ ਹੈ — ਤੁਹਾਡਾ ਸਭ ਤੋਂ ਵਧੀਆ ਆਫਰ ਕੀ ਹੈ?',
    walkout: 'ਚੱਲੇ ਜਾਓ',
    walkoutPrompt: 'ਜੇ ਇਹੀ ਆਖਰੀ ਕੀਮਤ ਹੈ ਤਾਂ ਮੈਂ ਚੱਲਾ ਜਾਵਾਂਗਾ।',
    whatIncluded: 'ਕੀ-ਕੀ ਸ਼ਾਮਲ ਹੈ?',
    whatIncludedPrompt: 'ਇਸ ਕੀਮਤ ਵਿੱਚ ਕੀ-ਕੀ ਮਿਲਦਾ ਹੈ?',
    optOutMsg: 'ਕੋਈ ਗੱਲ ਨਹੀਂ — ਤੁਸੀਂ ਰੈਗੂਲਰ ਕੀਮਤ ’ਤੇ ਖਰੀਦ ਸਕਦੇ ਹੋ। ਤੁਸੀਂ AI ਕੀਮਤ-ਨਿਰਧਾਰਨ ਤੋਂ ਬਾਹਰ ਹੋ ਗਏ।',
    triggerLabel: 'ਭਾਅ ਮੁੱਲ ਕਰੋ',
    triggerSub: 'ਕੀਮਤ ਥੋੜ੍ਹੀ ਵੱਧ ਲੱਗ ਰਹੀ ਹੈ? ਵਧੀਆ ਕੀਮਤ ਮੰਗੋ।',
    saveNow: 'ਹੁਣੇ ਬਚਾਓ',
    discountHint: 'ਤੁਰੰਤ ਡੀਲ ਪਾਓ',
    welcomeBack: 'ਮੁੜ ਸੁਆਗਤ!',
    greatDeal: 'ਤੁਹਾਨੂੰ ਵਧੀਆ ਡੀਲ ਮਿਲੀ!',
    dealWarmClose: 'ਤੁਹਾਡੇ ਨਾਲ ਭਾਅ ਮੁੱਲ ਕਰਕੇ ਚੰਗਾ ਲੱਗਾ — ਧੰਨਵਾਦ! ਕੋਡ ਲਗਾਓ ਅਤੇ ਅਨੰਦ ਲਓ!',
    dealRejected: 'ਇਸ ਵਾਰ ਡੀਲ ਨਹੀਂ ਬਣੀ। ਲਿਸਟਡ ਕੀਮਤ ਉਹੀ ਰਹੇਗੀ — ਅਤੇ ਦਰਵਾਜ਼ਾ ਹਮੇਸ਼ਾ ਖੁੱਲ੍ਹਾ ਹੈ। ਫਿਰ ਆਓ!',
    tabChat: 'ਗੱਲਬਾਤ',
    tabDeal: 'ਡੀਲ',
    offersRemaining: '{n} ਆਫਰ ਬਾਕੀ',
    expiresIn: '{n} ਵਿੱਚ ਬੰਦ ਹੋਵੇਗਾ',
    sendOffer: 'ਆਫਰ ਭੇਜੋ',
    send: 'ਭੇਜੋ',
    addToCart: 'ਕਾਰਟ ਵਿੱਚ ਜੋੜੋ',
    alternativesTitle: 'ਤੁਹਾਡੇ ਲਈ ਵਿਕਲਪ',
    viewProduct: 'ਉਤਪਾਦ ਵੇਖੋ',
    overBudget: 'ਬਜਟ ਤੋਂ ਉੱਪਰ',
    onSale: 'ਆਫਰ ’ਤੇ',
    alternativesPrompt: 'ਹੋਰ ਵਿਕਲਪ ਦਿਖਾਓ',
    offerEnded: 'ਇਹ ਆਫਰ ਵਿੰਡੋ ਖਤਮ ਹੋ ਗਈ ਹੈ।',
    checking: 'ਦੇਖਦਾ ਹਾਂ ਕੀ ਕਰ ਸਕਦਾ ਹਾਂ…',
    tryAgain: 'ਮਾਫ਼ ਕਰਨਾ, ਹੁਣੇ ਚੈੱਕ ਨਹੀਂ ਕਰ ਸਕਿਆ। ਫਿਰ ਕੋਸ਼ਿਸ਼ ਕਰੀਏ।',
    bundle_redirect: 'ਕੋਈ ਗੱਲ ਨਹੀਂ! ਹਰ ਚੀਜ਼ ਦੀ ਆਪਣੀ ਵੱਖਰੀ ਡੀਲ ਹੁੰਦੀ ਹੈ। ਹਰੇਕ ਲਈ ਸਭ ਤੋਂ ਵਧੀਆ ਆਫਰ ਦਿਖਾਉਂਦਾ ਹਾਂ — ਵਿਕਲਪਾਂ ਨਾਲ ਵੱਖ-ਵੱਖ ਕੀਮਤ ’ਤੇ ਮੋਲਭਾਵ ਕਰ ਸਕਦੇ ਹੋ। ਇਸ ਚੀਜ਼ ਦੀ ਡੀਲ ਖੁੱਲ੍ਹੀ ਰਹੇਗੀ।',
    bundle_coupon_redirect: 'ਚੰਗੀ ਖ਼ਬਰ — ਮੈਂ ਇਸ ਨੂੰ ਦੂਜੇ ਕੂਪਨ ਨਾਲ ਜੋੜ ਨਹੀਂ ਸਕਦਾ, ਪਰ ਸਭ ਤੋਂ ਵਧੀਆ ਪ੍ਰਤੀ-ਚੀਜ਼ ਕੀਮਤ ਜ਼ਰੂਰ ਦਿਖਾਵਾਂਗਾ।',
    clarify_offer_basis: 'ਇਕ ਛੋਟੀ ਪੁਸ਼ਟੀ: ਇਹ ਕੀਮਤ ਹਰ ਚੀਜ਼ ਦੀ ਹੈ ਜਾਂ ਸਾਰੀਆਂ ਇਕਾਈਆਂ ਦਾ ਕੁੱਲ? ਗਲਤ ਰਾਸ਼ੀ ਨਹੀਂ ਦੱਸਣੀ।',
    value_budget_clarification: 'ਸਮਝ ਗਿਆ! ਕੀਮਤ ਬਾਰੇ ਗੱਲ ਕਰਨ ਤੋਂ ਪਹਿਲਾਂ, ਤੁਹਾਡੀ ਚਿੰਤਾ ਜ਼ਿਆਦਾ ਇਸ ਬਾਰੇ ਹੈ ਕਿ {product} ਤੁਹਾਨੂੰ ਲੋਡੀਂਦੇ ਨਤੀਜੇ ਦੇਵੇਗਾ, ਜਾਂ ਇਸ ਬਾਰੇ ਹੈ ਕਿ {price} ਤੁਹਾਡੇ ਬਜਟ ਤੋਂ ਥੋੜ੍ਹਾ ਵੱਧ ਹੈ?',
    value_clarification_value_reply: 'ਸਮਝ ਗਿਆ - ਪਹਿਲਾਂ ਮੁੱਲ ਵੇਖੀਏ. {product} ਲਈ ਮੇਰੇ ਕੋਲ ਪ੍ਰਮਾਣਿਤ ਜਾਣਕਾਰੀ ਇਹ ਹੈ: {fact}.',
    value_clarification_no_fact: 'ਸਮਝ ਗਿਆ - {product} ਲਈ ਸੂਚੀ ਤੋਂ ਇਲਾਵਾ ਮੇਰੇ ਕੋਲ ਪ੍ਰਮਾਣਿਤ ਹੋਰ ਜਾਣਕਾਰੀ ਨਹੀਂ ਹੈ; ਮੈਂ ਕੁਝ ਨਹੀਂ ਬਣਾਵਾਂਗਾ।',
    bargainTitle: 'ਸਾਡੇ ਨਾਲ ਗੱਲਬਾਤ ਕਰੋ',
    makeOffer: 'ਆਫਰ ਕਰੋ',
    makeOfferSub: 'ਇਸ ਉਤਪਾਦ ਲਈ ਆਫਰ ਦਿਓ',
    youOffered: 'ਤੁਹਾਡਾ ਆਫਰ',
    counterOffer: 'ਜਵਾਬੀ ਆਫਰ',
    finalOffer: 'ਆਖਰੀ ਆਫਰ',
    acceptOffer: 'ਆਫਰ ਸਵੀਕਾਰ ਕਰੋ',
    yourFinalPrice: 'ਤੁਹਾਡੀ ਅੰਤਿਮ ਕੀਮਤ',
    startNew: 'ਨਵੀਂ ਗੱਲਬਾਤ ਸ਼ੁਰੂ ਕਰੋ',
    checkOfferError: 'ਤੁਹਾਡੇ ਆਫਰ ਦੀ ਜਾਂਚ ਕਰਦਿਆਂ ਕੁਝ ਗਲਤ ਹੋ ਗਿਆ।',
    expiredSession: 'ਇਹ ਆਫਰ ਸੈਸ਼ਨ ਖਤਮ ਹੋ ਗਿਆ ਹੈ।',
    negotiationEnded: 'ਇਹ ਗੱਲਬਾਤ ਖਤਮ ਹੋ ਗਈ ਹੈ।',
    privateNote: 'ਨਿੱਜੀ · ਕੋਈ ਸਪੈਮ ਨਹੀਂ · ਜਦੋਂ ਤੁਸੀਂ ਚੈਟ ਕਰਦੇ ਹੋ ਤੁਹਾਡੀ ਕੀਮਤ ਸੁਰੱਖਿਅਤ ਰਹਿੰਦੀ ਹੈ',
    minimise: 'ਚੈਟ ਛੋਟੀ ਕਰੋ',
    roundOf: 'ਰਾਊਂਡ {n} / {m}',
    lastRound: 'ਆਖਰੀ ਰਾਊਂਡ',
    priceProgress: 'ਹੁਣ ਤੱਕ ਦੀ ਸਭ ਤੋਂ ਵਧੀਆ ਕੀਮਤ',
    bestSoFar: 'ਸਭ ਤੋਂ ਵਧੀਆ:',
    railLabel: '{from} ਤੋਂ {to} ਤੱਕ',
    priceHeld: 'ਗੱਲ ਬਾਤ ਦੌਰਾਨ ਤੁਹਾਡੀ ਕੀਮਤ ਸੁਰੱਖਿਅਤ ਰਹਿੰਦੀ ਹੈ',
    shopkeeperOnline: 'ਦੁਕਾਨਦਾਰ ਆਨਲਾਈਨ',
    shippingCost: 'ਸ਼ਿਪਿੰਗ',
    orderTotal: 'ਕੁੱਲ',
    freeShipping: 'ਮੁਫ਼ਤ ਸ਼ਿਪਿੰਗ',
    dealAgreed: 'ਸੌਦਾ ਹੋ ਗਿਆ',
    dealClosed: 'ਸੌਦਾ ਬੰਦ',
    dealAtGlance: 'ਸੌਦਾ ਇੱਕ ਨਜ਼ਰ ਵਿੱਚ',
    yourNegotiation: 'ਤੁਹਾਡੀ ਗੱਲਬਾਤ',
    todaysGoal: 'ਅੱਜ ਦਾ ਟੀਚਾ',
    goalCloses: '{time} ਨੂੰ ਬੰਦ ਹੋਵੇਗਾ',
    thisStoreRuns: 'ਇਹ ਦੁਕਾਨ ਚਲਾਉਂਦਾ ਹੈ: {persona}',
    jumpToLatest: 'ਨਵੀਨਤਮ ਤੇ ਜਾਓ ({n})',
    dismiss: 'ਹਟਾਓ',
    close: 'ਬੰਦ ਕਰੋ',
    thisItem: 'ਇਹ ਚੀਜ਼',
    viewPlans: 'ਪਲਾਨ ਅਤੇ ਸੀਮਾਵਾਂ ਵੇਖੋ',
    final_code_offer: 'ਮੈਂ ਕਰ ਸਕਦਾ ਹਾਂ ਇਹੀ ਆਖਰੀ ਗੱਲ — ਇੱਥੇ {price} ਲਈ ਅਸਲੀ one-time ਕੋਡ ਹੈ: {code}। ਜੇ ਤੁਸੀਂ ਉਡੀਕਣਾ ਚਾਹੋ ਤਾਂ ਵੀ ਬਿਲਕੁਲ ਠੀਕ ਹੈ; ਫੈਸਲਾ ਤੁਹਾਡਾ ਹੈ।',
    checkout_locked_title: 'ਤੁਹਾਡਾ ਚੈੱਕਆਊਟ ਖੁੱਲ ਗਿਆ ਹੈ',
    checkout_locked_body: 'ਇਸ ਆਰਡਰ ਨੂੰ ਪੂਰਾ ਕਰਦੇ ਸਮੇਂ ਮੈਂ ਸੌਦੇਬਾਜ਼ੀ ਚੈਟ ਬੰਦ ਕਰ ਦਿੱਤੀ ਹੈ। ਕੁਝ ਖਰੀਦਣ ਤੋਂ ਬਾਅਦ ਵਾਪਸ ਆਓ; ਨਵੇਂ ਸੌਦੇ ਨਾਲ ਮੈਂ ਇੱਥੇ ਹੀ ਰਹਾਂਗਾ।',
    last_bought: 'ਆਖਰੀ ਖਰੀਦ: {product}, {price}, {date}.',
    continue_checkout: 'ਚੈੱਕਆਊਟ ਜਾਰੀ ਰੱਖੋ',
    dealAgreedAt: '{price} ਤੇ ਸੌਦਾ ਹੋ ਗਿਆ',
  },
}

export function uiText(
  lang: string | undefined | null,
  key: UiKey,
  vars?: Record<string, string | number>,
): string {
  const table = (lang && (I18N as Record<string, Translations>)[lang]) || I18N.en
  let s = table[key] ?? I18N.en[key] ?? key
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      s = s.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v))
    }
  }
  return s
}