export const GOOGLE_TAG_CONTAINER_ID = 'GTM-NHW844VQ'
export const GA_MEASUREMENT_ID = 'G-KJQREX1JDN'

export default function GoogleAnalytics() {
  return (
    <>
      <script async src={`https://www.googletagmanager.com/gtm.js?id=${GOOGLE_TAG_CONTAINER_ID}`} />
      <script
        dangerouslySetInnerHTML={{
          __html: `window.dataLayer = window.dataLayer || [];\nfunction gtag(){dataLayer.push(arguments);}\ngtag('js', new Date());`,
        }}
      />
    </>
  )
}
