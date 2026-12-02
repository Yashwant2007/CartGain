'use client'

import { useEffect, useState } from 'react'
import LivingShopkeeper3D from './LivingShopkeeper3D.lazy'
import V2ShopkeeperAvatar from './V2ShopkeeperAvatar'
import ShopkeeperAvatar from './ShopkeeperAvatar'
import { toCharacter3DState } from '@/lib/bargain/character3d/state-map'
import type { ExpressionState } from '@/lib/bargain/experience/expressions'
import type { AvatarState } from '@/lib/bargain/experience/avatar-state'
import type { GestureName } from '@/lib/bargain/experience/character'
import { POSITION_DESCRIPTORS, type AvatarPosition } from '@/lib/bargain/experience/positions'
import type { AvatarVariant, CharacterStyle, ShopkeeperPersonality } from '@/lib/bargain/experience/types'
import type { LivingEvent, LivingEventContext } from '@/lib/bargain/experience/avatar-state'
import { isVrmAvatarVariant } from '@/lib/bargain/experience/vrm-shopkeepers'
import { REACTION_MOTION, REACTION_STATE, type BargainReaction } from '@/lib/bargain/experience/reactions'

interface Props {
  personality: ShopkeeperPersonality
  expression: ExpressionState
  /** Living Shopkeeper body state. */
  state?: AvatarState
  /** Real event and context for the shared 3D planner. */
  event?: LivingEvent
  eventSequence?: number
  eventContext?: LivingEventContext
  /** Body language for the current state. */
  gesture?: GestureName
  /** Chat-driven sprite reaction for Morgan, Riley and Alex. */
  reaction?: BargainReaction | null
  /** Where the character is standing (explicit position manager). */
  position?: AvatarPosition
  /** Merchant-selected avatar. Omitted means legacy robot when 3D is enabled. */
  avatarVariant?: AvatarVariant
  /** Visual rendering style of the character. */
  characterStyle?: CharacterStyle
  /** Disable decorative (nonessential) motion. */
  essentialMotionOnly?: boolean
  name: string
  status: string
  line: string
  motionEnabled?: boolean
  /** Normalised gaze target in [-1, 1]; eyes follow the shopper's cursor. */
  gaze?: { x: number; y: number } | null
  /**
   * Render the shared articulated Three.js robot when enabled.
   */
  enable3D?: boolean
  /** Active bargain card observed in viewport coordinates for spatial animation. */
  targetRef?: React.RefObject<HTMLElement | null> | null
  /** Interactive controls that the character must remain clear of. */
  forbiddenRefs?: (React.RefObject<HTMLElement | null> | null)[]
  /** Show an asset diagnostic in merchant previews, never to shoppers. */
  showUnavailable?: boolean
  /** Compact avatar-only rendering used by the storefront invitation. */
  compact?: boolean
  /** Side-rail rendering used by the bargain chat so the conversation owns the height. */
  side?: boolean
  onUnavailable?: () => void
  /** Negotiated final price (public) to show beneath the avatar in side-rail mode. */
  price?: number | null
  currencySymbol?: string
  shipping?: { shippingCost: number; freeShipping: boolean } | null
}

const STAGE_CSS = `
.cg-stage {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 16px 10px;
  overflow: visible;
  flex-shrink: 0;
  width: 100%;
  height: auto;
  min-height: 220px;
  border-right: 1px solid #eef2f7;
  pointer-events: auto;
  background: linear-gradient(180deg, #f8fafc 0%, #ffffff 100%);
}
.cg-stage-spot {
  display: none;
}
.cg-stage-avatar {
  position: relative;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 110px;
  height: 110px;
  margin-bottom: 10px;
}
.cg-stage-avatar::after {
  content: "";
  position: absolute;
  left: 50%;
  bottom: -4px;
  width: 30px;
  height: 3px;
  transform: translateX(-50%);
  border-radius: 50%;
  background: rgba(15,118,110,0.15);
  filter: blur(1px);
}
.cg-stage-halo {
  position: absolute;
  inset: -8px;
  border-radius: 50%;
  border: 1px solid rgba(99,102,241,0.4);
  pointer-events: none;
  opacity: 0;
}
.cg-stage[data-expression="thinking"] .cg-stage-halo,
.cg-stage[data-expression="curious"] .cg-stage-halo {
  opacity: 1;
  animation: cgStageHalo 1.15s ease-in-out infinite;
}
.cg-stage[data-expression="celebrating"] .cg-stage-halo {
  opacity: 1;
  border-color: rgba(22,163,74,0.4);
  box-shadow: 0 0 0 5px rgba(34,197,94,0.08);
  animation: cgStageHalo 0.9s ease-in-out 1;
}
.cg-stage-copy {
  position: relative;
  z-index: 2;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  width: 100%;
  min-width: 0;
  padding: 0 6px;
}
.cg-stage-name {
  display: flex;
  align-items: center;
  gap: 5px;
  margin: 0;
  font-size: 12px;
  font-weight: 700;
  color: #0f172a;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.cg-stage-status {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  flex-shrink: 0;
  font-size: 9.5px;
  font-weight: 600;
  color: #059669;
}
.cg-stage-status::before {
  content: "";
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: #059669;
  display: inline-block;
}
.cg-stage-line {
  max-width: 100%;
  font-size: 10.5px;
  line-height: 1.3;
  color: #475569;
  text-align: center;
  white-space: normal;
  overflow-wrap: break-word;
  min-width: 0;
}
.cg-stage-price {
  margin-top: 4px;
  padding: 4px 8px;
  font-size: 10.5px;
  font-weight: 700;
  color: #0f172a;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
  background: #f8fafc;
  border-radius: 8px;
  border: 1px solid #eef2f7;
}
.cg-stage.cg-stage--compact {
  height: 56px;
  min-height: 56px;
  padding: 8px;
  gap: 4px;
}
.cg-stage.cg-stage--compact .cg-stage-avatar {
  width: 56px;
  height: 56px;
}
.cg-stage.cg-stage--compact .cg-stage-avatar::after {
  width: 32px;
  height: 4px;
  bottom: -4px;
}
.cg-stage.cg-stage--compact .cg-stage-copy {
  padding: 0 4px;
  gap: 2px;
}
.cg-stage.cg-stage--compact .cg-stage-name { font-size: 10.5px; }
.cg-stage.cg-stage--compact .cg-stage-line { font-size: 9px; line-height: 1.2; }
.cg-stage.cg-stage--compact .cg-stage-price { font-size: 9px; padding: 4px 8px; }
.cg-stage.cg-stage--side {
  display: flex;
  flex-direction: column;
  align-items: center;
  width: 100px;
  height: auto;
  min-height: 0;
  gap: 8px;
  padding: 12px 6px 14px;
  border-right: 1px solid #eef2f7;
  background: linear-gradient(180deg, #f8fafc 0%, #ffffff 100%);
  overflow: visible;
}
.cg-stage.cg-stage--side .cg-stage-halo,
.cg-stage.cg-stage--side .cg-stage-spot { display: none; }
.cg-stage.cg-stage--side .cg-stage-avatar {
  width: 106px;
  height: 106px;
  align-items: center;
  justify-content: center;
  margin: 0 auto 8px;
}
.cg-stage.cg-stage--side .cg-stage-copy {
  width: 100%;
  flex: 0 0 auto;
  align-items: center;
  text-align: center;
  gap: 3px;
  padding: 0 4px;
}
.cg-stage.cg-stage--side .cg-stage-name {
  font-size: 11px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.cg-stage.cg-stage--side .cg-stage-line {
  font-size: 9.5px;
  line-height: 1.3;
  max-width: 100%;
}
.cg-stage.cg-stage--side .cg-stage-price {
  margin-top: 3px;
  padding: 3px 6px;
  font-size: 10px;
  font-weight: 700;
  color: #0f172a;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
  background: #f8fafc;
  border-radius: 6px;
  border: 1px solid #eef2f7;
}
@media (max-width: 640px), (pointer: coarse) {
  .cg-stage { gap: 5px; padding: 10px; min-height: 64px; }
  .cg-stage-name { font-size: 12px; }
  .cg-stage-avatar { width: 96px; height: 96px; }
  .cg-stage-avatar::after { width: 44px; height: 6px; }
  .cg-stage.cg-stage--compact .cg-stage-avatar { width: 56px; height: 56px; }
  .cg-stage.cg-stage--compact .cg-stage-avatar > * { transform: scale(.85); transform-origin: 50% 100%; }
  .cg-stage.cg-stage--side { width: 100px; padding: 6px 4px 8px; }
  .cg-stage.cg-stage--side .cg-stage-avatar {
    width: 94px;
    height: 94px;
    transform: none;
    transform-origin: center;
    margin: 0 auto 5px;
  }
  .cg-stage.cg-stage--side .cg-stage-copy { display: flex; }
}
@container cgwidget (max-width: 520px) {
  .cg-stage.cg-stage--side { width: 96px; padding: 6px 4px 8px; }
  .cg-stage.cg-stage--side .cg-stage-avatar {
    width: 84px;
    height: 84px;
    transform: none;
    transform-origin: center;
    margin: 0 auto 5px;
  }
  .cg-stage.cg-stage--side .cg-stage-copy { display: flex; }
}
@media (prefers-reduced-motion: reduce) {
  .cg-stage-halo, .cg-stage-line { animation: none !important; }
}
`;

export default function ShopkeeperStage({
  personality,
  expression,
  state,
  event,
  eventSequence,
  eventContext,
  gesture = 'rest',
  position = 'conversation',
  reaction = null,
  avatarVariant,
  characterStyle = 'signature',
  essentialMotionOnly = false,
  name,
  status,
  line,
  motionEnabled = true,
  gaze = null,
  enable3D = false,
  showUnavailable = false,
  compact = false,
  side = false,
  onUnavailable,
  targetRef = null,
  forbiddenRefs = [],
  price = null,
  currencySymbol = '₹',
  shipping = null,
}: Props) {
  const descriptor = POSITION_DESCRIPTORS[position] ?? POSITION_DESCRIPTORS.conversation
  const [webglAvailable, setWebglAvailable] = useState(true)
  const [spatialTarget, setSpatialTarget] = useState<DOMRectReadOnly | null>(null)
  useEffect(() => {
    const target = targetRef?.current
    if (!target) { setSpatialTarget(null); return }
    let frame = 0
    const measure = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => setSpatialTarget(target.getBoundingClientRect()))
    }
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null
    observer?.observe(target)
    window.addEventListener('resize', measure, { passive: true })
    window.addEventListener('scroll', measure, { passive: true, capture: true })
    measure()
    return () => {
      cancelAnimationFrame(frame)
      observer?.disconnect()
      window.removeEventListener('resize', measure)
      window.removeEventListener('scroll', measure, true)
    }
  }, [targetRef])
  const selectedVariant = avatarVariant ?? (enable3D ? 'robot' : 'none')
  const reactionState = reaction ? REACTION_STATE[reaction] : state
  const reactionMotion = reaction ? REACTION_MOTION[reaction] : null
  const useVrm = isVrmAvatarVariant(selectedVariant)
  const useV2 = selectedVariant === 'morgan' || selectedVariant === 'riley' || selectedVariant === 'alex' || useVrm
  const useInline = selectedVariant === 'signature' || selectedVariant === 'minimal'
  const showInlineFallback = selectedVariant === 'robot' && enable3D && !webglAvailable
  const render3D = selectedVariant === 'robot' && enable3D && webglAvailable
  const renderer = useVrm ? 'vrm' : useV2 ? 'v2-sprite' : useInline ? 'inline' : render3D ? '3d' : showInlineFallback ? 'inline-fallback' : webglAvailable ? 'disabled' : 'unavailable'
  return (
    <div
      className={`cg-stage ${descriptor.className}${compact ? ' cg-stage--compact' : ''}${side ? ' cg-stage--side' : ''}`}
      data-expression={expression}
      data-avatar-personality={personality}
      data-avatar-state={state ?? ''}
      data-avatar-position={position}
      data-avatar-variant={selectedVariant}
      data-gesture={gesture}
      data-avatar-reaction={reaction ?? ''}
      data-reaction-motion={reactionMotion ?? ''}
      data-reaction-state={reaction ? reactionState : ''}
      data-character-style={characterStyle}
      data-essential-motion={essentialMotionOnly ? 'true' : 'false'}
      data-compact={compact ? 'true' : 'false'}
      data-side={side ? 'true' : 'false'}
      data-avatar-renderer={renderer}
    >
      <style dangerouslySetInnerHTML={{ __html: STAGE_CSS }} />
      <div className="cg-stage-avatar">
        <span className="cg-stage-halo" aria-hidden="true" />
        {useVrm ? (
          <V2ShopkeeperAvatar
            variant={selectedVariant as 'morgan' | 'riley' | 'alex'}
            expression={expression}
            state={state}
            eventSequence={eventSequence}
            motionEnabled={motionEnabled}
            essentialMotionOnly={essentialMotionOnly}
            reaction={reaction}
          />
        ) : useInline || showInlineFallback ? (
          <ShopkeeperAvatar
            personality={personality}
            expression={expression}
            state={state}
            reaction={reaction}
            gesture={gesture}
            characterStyle={characterStyle}
            motionEnabled={motionEnabled}
            essentialMotionOnly={essentialMotionOnly}
            gaze={gaze}
          />
        ) : render3D ? (
          <LivingShopkeeper3D
            personality={personality}
            state={toCharacter3DState(reactionState, personality)}
            event={event}
            eventSequence={eventSequence}
            eventContext={eventContext}
            motionEnabled={motionEnabled}
            essentialMotionOnly={essentialMotionOnly}
            quality="high"
            size={192}
            spatialTarget={spatialTarget ?? undefined}
            forbiddenRefs={forbiddenRefs}
            onUnavailable={() => {
              setWebglAvailable(false)
              onUnavailable?.()
            }}
          />
        ) : null}
        {showUnavailable && !webglAvailable && (
          <div className="cg-stage-unavailable" role="status">
            The interactive 3D robot could not load in this browser. The bargain chat remains available.
          </div>
        )}
      </div>
      <div className="cg-stage-copy">
        <div className="cg-stage-name">
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0, flex: 1 }}>{name}</span>
          <span className="cg-stage-status">{status}</span>
        </div>
        <span className="cg-stage-line">{line}</span>
        {side && price != null && (
          <div className="cg-stage-price">
            <span style={{ fontWeight: 800, color: '#0f172a' }}>{currencySymbol ?? ''}{price.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</span>
            {shipping && shipping.freeShipping ? (
              <span style={{ fontSize: 10, color: '#15803d', fontWeight: 600, marginLeft: 6 }}>Free shipping</span>
            ) : shipping && shipping.shippingCost > 0 ? (
              <span style={{ fontSize: 10, color: '#64748b', fontWeight: 600, marginLeft: 6 }}>
                + {currencySymbol ?? ''}{shipping.shippingCost.toLocaleString('en-IN', { maximumFractionDigits: 2 })} shipping
              </span>
            ) : null}
          </div>
        )}
      </div>
    </div>
  )
}