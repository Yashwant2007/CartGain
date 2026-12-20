/**
 * @jest-environment jsdom
 */
import { cleanup, render } from '@testing-library/react'
import React from 'react'

jest.mock('next/script', () => {
  const React = require('react')
  return function Script({ src, id, dangerouslySetInnerHTML, ...props }: any) {
    return React.createElement('script', {
      src,
      id,
      ...props,
      dangerouslySetInnerHTML,
    })
  }
})

import GoogleAnalytics, { GA_MEASUREMENT_ID, GOOGLE_TAG_CONTAINER_ID } from '@/components/GoogleAnalytics'

describe('GoogleAnalytics', () => {
  afterEach(() => {
    cleanup()
  })

  it('loads the Google tag container exactly once with the configured measurement id', () => {
    const { container } = render(<GoogleAnalytics />)
    const html = container.innerHTML

    expect(GOOGLE_TAG_CONTAINER_ID).toBe('GTM-NHW844VQ')
    expect(GA_MEASUREMENT_ID).toBe('G-KJQREX1JDN')
    expect(container.querySelectorAll('script')).toHaveLength(2)
    expect(html).toContain('https://www.googletagmanager.com/gtm.js?id=GTM-NHW844VQ')
    expect(html).toContain("window.dataLayer = window.dataLayer || []")
    expect(html).toContain("gtag('js', new Date())")
    expect(html).not.toContain('G-K6JRGC3MMC')
    expect(html).not.toContain('googletagmanager.com/gtag/js?id=')
  })
})
