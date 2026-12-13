jest.mock('nodemailer');

import { buildUnsubscribeHeaders, htmlToText, EmailTemplates } from '../email';

describe('buildUnsubscribeHeaders', () => {
  it('returns undefined when there is nothing to add', () => {
    expect(buildUnsubscribeHeaders()).toBeUndefined();
    expect(buildUnsubscribeHeaders('', {})).toBeUndefined();
  });

  it('adds one-click List-Unsubscribe headers for an https URL', () => {
    const headers = buildUnsubscribeHeaders('https://cart-gain.com/api/opt-out?t=abc');
    expect(headers).toEqual({
      'List-Unsubscribe': '<https://cart-gain.com/api/opt-out?t=abc>',
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    });
  });

  it('ignores non-http(s) unsubscribe values', () => {
    expect(buildUnsubscribeHeaders('mailto:stop@example.com')).toBeUndefined();
    expect(buildUnsubscribeHeaders('not a url')).toBeUndefined();
  });

  it('keeps explicit headers and never overwrites them', () => {
    const headers = buildUnsubscribeHeaders('https://cart-gain.com/api/opt-out?t=abc', {
      'List-Unsubscribe': '<https://example.com/custom>',
      'X-Campaign': 'cart-recovery',
    });
    expect(headers).toEqual({
      'List-Unsubscribe': '<https://example.com/custom>',
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      'X-Campaign': 'cart-recovery',
    });
  });
});

describe('htmlToText', () => {
  it('strips tags, styles and decodes common entities', () => {
    const text = htmlToText(
      '<style>.x{color:red}</style><p>Hi&nbsp;Priya&nbsp;&amp; team</p><p>Your <strong>shirt</strong> is saved.</p>',
    );
    expect(text).not.toMatch(/<[^>]+>/);
    expect(text).not.toMatch(/color:red/);
    expect(text).toContain('Hi Priya & team');
    expect(text).toContain('Your shirt is saved.');
  });

  it('turns breaks and block ends into newlines', () => {
    const text = htmlToText('Line one<br>Line two</p><p>Line three');
    expect(text.split('\n').filter(Boolean)).toEqual(['Line one', 'Line two', 'Line three']);
  });
});

describe('EmailTemplates.abandoned deliverability', () => {
  const items = [{ name: 'Linen Shirt', price: 2000, quantity: 1 }];

  const render = () =>
    EmailTemplates.abandoned(
      'Priya',
      items,
      2000,
      'https://cart-gain.com/r/cart_1?c=email',
      'Acme',
      '₹',
      'Priya, the linen shirt you picked is still yours whenever you want it.',
      'https://cart-gain.com/api/opt-out?t=abc',
      {
        checkoutUrl: 'https://acme.myshopify.com/checkout/1',
        bargainUrl: 'https://cart-gain.com/r/cart_1?c=email&to=bargain',
      },
    );

  it('includes a hidden inbox preheader line', () => {
    const html = render();
    const idx = html.indexOf('mso-hide: all');
    expect(idx).toBeGreaterThan(-1);
    const preheaderRegion = html.slice(idx, idx + 400);
    expect(preheaderRegion).toContain('Priya');
    expect(preheaderRegion).toContain('linen shirt');
  });

  it('renders both the checkout CTA and the bargain CTA', () => {
    const html = render();
    expect(html).toContain('https://acme.myshopify.com/checkout/1');
    expect(html).toContain('https://cart-gain.com/r/cart_1?c=email&amp;to=bargain');
    expect(html).toMatch(/Complete Your Order/i);
    expect(html).toMatch(/Name Your Price/i);
  });

  it('carries a working one-click unsubscribe link', () => {
    const html = render();
    expect(html).toContain('https://cart-gain.com/api/opt-out?t=abc');
    expect(html).toMatch(/Unsubscribe/i);
  });
});

describe('EmailTemplates.abandoned does not repeat itself', () => {
  const items = [{ name: 'Linen Shirt', price: 2000, quantity: 1 }];
  const cartUrl = 'https://cart-gain.com/r/cart_1?c=email';
  const optOut = 'https://cart-gain.com/api/opt-out?t=abc';

  const preheaderOf = (html: string) => {
    const match = html.match(/mso-hide: all;[^>]*>([^<]*)</);
    return match ? match[1] : '';
  };

  it('shows the offer code once, not again in the coupon band', () => {
    const html = EmailTemplates.abandoned(
      'Priya',
      items,
      2000,
      cartUrl,
      'Acme',
      '₹',
      'Hi Priya, your Linen Shirt is saved and waiting.\nUse SAVE10 for 10% off when you check out.',
      optOut,
      { offer: { code: 'SAVE10', value: 10, type: 'percentage' } },
    );
    const occurrences = (html.match(/SAVE10/g) || []).length;
    expect(occurrences).toBe(1);
    expect(html).not.toContain('Use this code at checkout');
  });

  it('does not repeat the shipping/taxes note when the body already says it', () => {
    const html = EmailTemplates.abandoned(
      'Priya',
      items,
      2000,
      cartUrl,
      'Acme',
      '₹',
      'Your Linen Shirt is saved.\nShipping and taxes are calculated at checkout.',
      optOut,
    );
    const occurrences = (html.match(/calculated at checkout/gi) || []).length;
    expect(occurrences).toBe(1);
    expect(html).not.toContain('may add to the total');
  });

  it('does not duplicate the greeting name in the preheader', () => {
    const html = EmailTemplates.abandoned(
      'Priya',
      items,
      2000,
      cartUrl,
      'Acme',
      '₹',
      'Hi Priya, the Linen Shirt is still yours whenever you want it.',
      optOut,
    );
    const preheader = preheaderOf(html);
    expect(preheader).toContain('Linen Shirt');
    expect(preheader).not.toMatch(/Priya,\s*Hi Priya/i);
    expect((preheader.match(/Priya/g) || []).length).toBe(1);
  });

  it('does not reuse the visible hero as the preheader', () => {
    const hero = 'A very specific hero line for you';
    const html = EmailTemplates.abandoned(
      'Priya',
      items,
      2000,
      cartUrl,
      'Acme',
      '₹',
      `${hero}. The Linen Shirt is still saved.`,
      optOut,
      { headline: hero },
    );
    const preheader = preheaderOf(html);
    expect(preheader).not.toContain(hero);
    expect(preheader).toContain('Linen Shirt');
  });
});
