import dynamic from 'next/dynamic'
import type { LivingShopkeeper3DProps } from './LivingShopkeeper3D'

/**
 * The living shopkeeper is rendered with Three.js and must never be part of
 * Next.js SSR (no WebGL on the server). It mounts only after hydration.
 *
 * While the Three.js module is still loading we render an instant SVG shopkeeper
 * avatar so the customer never sees a blank corner — the real 3D figure swaps in
 * as soon as WebGL is ready.
 */
const LivingShopkeeper3D = dynamic<LivingShopkeeper3DProps>(
  () => import('./LivingShopkeeper3D'),
  {
    ssr: false,
    loading: () => (
      <div
        className="cg-avatar-instant"
        aria-hidden="true"
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          borderRadius: 12,
          background: '#eef2f7',
          color: '#64748b',
          fontSize: 48,
        }}
      >
        👋
      </div>
    ),
  }
)

export default LivingShopkeeper3D
