# La Neta - OddsJam-Inspired Design Overhaul Plan

## Executive Summary

This plan outlines the changes needed to make La Neta look more like OddsJam, with special focus on mobile experience. The goal is to adopt OddsJam's professional, conversion-focused design patterns while maintaining La Neta's Mexican market identity.

---

## Current State vs Target State

| Aspect | La Neta (Current) | OddsJam (Target) |
|--------|-------------------|------------------|
| Color Scheme | Dark mode, orange accent | Light mode with blue accent |
| Header | Minimal (logo + 1 CTA) | Full nav + hamburger menu |
| Mobile Nav | Icon-only | Hamburger + sidebar drawer |
| Trust Indicators | Badge only | Stats, testimonials, social proof |
| Footer | Basic links | Multi-column comprehensive |
| Odds Display | Cards with best odds | Row-based with sportsbook logos |
| CTAs | Single "Obtener Oferta" | Multiple strategic CTAs |
| Features Page | None | Tools/features showcase |

---

## Phase 1: Mobile Navigation Overhaul (High Priority)

### 1.1 Add Mobile Hamburger Menu + Sidebar

**File:** `src/components/organisms/Header.tsx`

Changes:
- Add hamburger icon (3 lines) for mobile
- Create slide-in sidebar drawer component
- Include navigation items: Sports, Tools, Pricing, About
- Add close button (X) and backdrop overlay
- Animate with slide-from-left transition

**New Component:** `src/components/organisms/MobileSidebar.tsx`

```
Structure:
├── Backdrop (semi-transparent, click to close)
├── Sidebar Panel (w-80, slide from left)
│   ├── Header (Logo + Close button)
│   ├── User Actions (Login / Sign up)
│   ├── Navigation Links
│   │   ├── Sports (collapsible with sub-items)
│   │   ├── Tools (collapsible)
│   │   ├── Calculators
│   │   └── Resources
│   ├── Divider
│   └── Footer (Social links, Legal)
```

### 1.2 Add Bottom Navigation Bar (Mobile Only)

**New Component:** `src/components/organisms/BottomNav.tsx`

Quick access tabs:
- Home (house icon)
- Sports (ball icon)
- Live (pulse icon) - with red dot indicator
- Compare (scales icon)
- More (grid icon)

```css
/* Positioning */
position: fixed;
bottom: 0;
left: 0;
right: 0;
z-index: 40;
height: 64px;
background: bg-secondary with blur
border-top: 1px solid border
```

---

## Phase 2: Color Scheme & Theme Updates

### 2.1 Add Light Mode Support

**File:** `tailwind.config.ts`

Add light mode color tokens:

```typescript
light: {
  bg: {
    primary: '#FFFFFF',
    secondary: '#F8FAFC',
    tertiary: '#F1F5F9',
    elevated: '#E2E8F0',
  },
  text: {
    primary: '#0F172A',
    secondary: '#475569',
    tertiary: '#64748B',
  },
  accent: {
    primary: '#2563EB', // Blue (OddsJam-style)
    // Keep orange as secondary accent for Mexican identity
  }
}
```

### 2.2 Add Theme Toggle

**New Component:** `src/components/atoms/ThemeToggle.tsx`

- Sun/Moon icon toggle
- Store preference in localStorage
- Apply `dark` class to html element

### 2.3 Update Global Styles

**File:** `src/app/globals.css`

Add CSS variables for both themes with smooth transition.

---

## Phase 3: Enhanced Odds Display

### 3.1 Redesign EventCard for Mobile

**File:** `src/components/organisms/EventCard.tsx`

Changes:
- More prominent sportsbook logos
- Horizontal scroll for odds on mobile
- Add "BET" CTA button next to best odds
- Show potential payout calculation
- Better visual hierarchy for live events

New mobile layout:
```
┌─────────────────────────────────────────┐
│ ⚽ Liga MX          🔴 LIVE    2:30 PM │
├─────────────────────────────────────────┤
│                                         │
│  [Logo] América    vs    Cruz Azul [Logo]│
│           2 - 1                         │
│                                         │
├─────────────────────────────────────────┤
│  Home     Draw      Away                │
│ ┌──────┐ ┌──────┐ ┌──────┐              │
│ │ 2.45 │ │ 3.20 │ │ 2.85 │   [Compare] │
│ │🔥Best│ │      │ │      │              │
│ │CAL   │ │BET365│ │CODERE│              │
│ └──────┘ └──────┘ └──────┘              │
└─────────────────────────────────────────┘
```

### 3.2 Add Sportsbook Logo Display

**New Component:** `src/components/atoms/SportsbookLogo.tsx`

- SVG logos for each sportsbook
- Fallback to text abbreviation
- Sizes: sm (16px), md (24px), lg (32px)

### 3.3 Horizontal Odds Scroller (Mobile)

**New Component:** `src/components/molecules/OddsScroller.tsx`

- Horizontal scroll for multiple sportsbooks
- Snap scrolling for better UX
- Show 3 sportsbooks, scroll for more
- "See all" link

---

## Phase 4: Trust & Conversion Elements

### 4.1 Add Stats Banner

**New Component:** `src/components/organisms/StatsBanner.tsx`

Display trust indicators:
- "50,000+ usuarios activos"
- "10+ casas de apuestas"
- "Actualización en tiempo real"
- "100% gratis"

Design:
- 4-column grid on desktop
- 2-column on tablet
- Horizontal scroll on mobile
- Icons + numbers + labels

### 4.2 Add Testimonials Section

**New Component:** `src/components/organisms/Testimonials.tsx`

- Carousel of user testimonials
- Avatar, name, quote
- Star rating
- Autoplay with pause on hover

### 4.3 Enhanced Hero Section

**File:** `src/app/page.tsx`

Add to hero:
- Background image/pattern (Mexican-inspired)
- Prominent stats ("Ahorra hasta $500/mes")
- Multiple CTAs
- App store badges (future)

---

## Phase 5: Comprehensive Footer

### 5.1 Redesign Footer

**File:** `src/components/organisms/Footer.tsx`

New structure:
```
┌─────────────────────────────────────────────────────┐
│                    [La Neta Logo]                   │
│         El comparador de cuotas #1 de México        │
├──────────┬──────────┬──────────┬───────────────────┤
│ Deportes │ Herramientas│ Casas    │ Recursos        │
│ ──────── │ ──────────  │ ───────  │ ────────        │
│ Fútbol   │ Comparador  │ Caliente │ Blog            │
│ Béisbol  │ Calculadora │ Codere   │ Guías           │
│ Basket   │ Arbitraje   │ Betway   │ FAQ             │
│ Tennis   │ +EV Finder  │ bet365   │ Contacto        │
│ Box      │             │ Betano   │                 │
├─────────────────────────────────────────────────────┤
│ [Facebook] [Instagram] [Twitter] [TikTok] [YouTube] │
├─────────────────────────────────────────────────────┤
│ 🔞 Solo mayores de 18 años                          │
│ Juega responsablemente | SEGOB: XXX-XXX-XXXX        │
│ © 2026 La Neta | Términos | Privacidad              │
└─────────────────────────────────────────────────────┘
```

---

## Phase 6: Tools/Features Page

### 6.1 Create Tools Showcase Page

**New File:** `src/app/herramientas/page.tsx`

Sections:
1. Hero with "Herramientas de Apuestas Profesionales"
2. Feature cards grid:
   - Comparador de Cuotas
   - Calculadora de Apuestas
   - Arbitraje Finder
   - +EV Bets
   - Alertas de Cuotas
   - Historial de Cuotas

### 6.2 Feature Card Component

**New Component:** `src/components/molecules/FeatureCard.tsx`

```
┌─────────────────────────┐
│      [Icon/Image]       │
│                         │
│    Comparador de        │
│       Cuotas            │
│                         │
│ Compara cuotas de 10+   │
│ casas en tiempo real    │
│                         │
│      [Usar Ahora →]     │
└─────────────────────────┘
```

---

## Phase 7: Mobile-Specific Optimizations

### 7.1 Touch-Friendly Interactions

- Increase tap targets to minimum 44x44px
- Add haptic feedback indicators (visual)
- Implement pull-to-refresh on event lists
- Add swipe gestures for cards

### 7.2 Mobile Event List View

**New Component:** `src/components/organisms/EventList.tsx`

Alternative to grid - compact list view for mobile:
- Single column
- More events visible
- Quick-tap to expand
- Sticky date headers

### 7.3 Mobile Odds Comparison Modal

**File:** `src/components/organisms/OddsComparisonModal.tsx`

Changes:
- Full-screen bottom sheet on mobile
- Swipe down to close
- Tabs for different markets
- Sticky header with event info
- Floating "Mejor apuesta" CTA

---

## Phase 8: Performance & Polish

### 8.1 Loading States

- Skeleton loaders matching new designs
- Progressive image loading
- Optimistic UI updates

### 8.2 Animations

Add micro-interactions:
- Button press feedback
- Card hover/tap states
- Smooth page transitions
- Odds change animations (already exists)

### 8.3 Accessibility

- ARIA labels for all interactive elements
- Keyboard navigation for sidebar
- Focus management in modals
- Screen reader announcements for live updates

---

## Implementation Priority

### Sprint 1 (Must Have - Mobile Critical)
1. ✅ Mobile hamburger menu + sidebar
2. ✅ Bottom navigation bar
3. ✅ Enhanced EventCard mobile layout
4. ✅ Sportsbook logos

### Sprint 2 (Should Have - Trust Building)
5. Stats banner
6. Enhanced footer
7. Light mode support
8. Theme toggle

### Sprint 3 (Nice to Have - Growth)
9. Testimonials section
10. Tools/features page
11. Mobile event list view
12. Bottom sheet modal

### Sprint 4 (Polish)
13. Animations & micro-interactions
14. Performance optimizations
15. Accessibility audit
16. Final polish

---

## File Changes Summary

### New Files to Create
```
src/components/organisms/MobileSidebar.tsx
src/components/organisms/BottomNav.tsx
src/components/organisms/StatsBanner.tsx
src/components/organisms/Testimonials.tsx
src/components/organisms/EventList.tsx
src/components/molecules/FeatureCard.tsx
src/components/molecules/OddsScroller.tsx
src/components/atoms/SportsbookLogo.tsx
src/components/atoms/ThemeToggle.tsx
src/app/herramientas/page.tsx
src/contexts/ThemeContext.tsx
```

### Files to Modify
```
src/components/organisms/Header.tsx (hamburger menu)
src/components/organisms/Footer.tsx (comprehensive redesign)
src/components/organisms/EventCard.tsx (mobile layout)
src/components/organisms/OddsComparisonModal.tsx (bottom sheet)
src/app/page.tsx (hero, stats, layout)
src/app/layout.tsx (bottom nav, theme provider)
src/app/globals.css (light mode variables)
tailwind.config.ts (light mode colors)
```

---

## Design Tokens Reference

### OddsJam-Inspired Colors (Light Mode)
```css
--color-primary: #2563EB;      /* Blue */
--color-primary-hover: #1D4ED8;
--color-secondary: #10B981;    /* Green for positive */
--color-danger: #EF4444;       /* Red for negative */
--color-bg-primary: #FFFFFF;
--color-bg-secondary: #F8FAFC;
--color-text-primary: #0F172A;
--color-text-secondary: #475569;
```

### Keep for Mexican Identity
```css
--color-accent-mexican: #FF6B35; /* Orange accent */
--color-accent-mexican-secondary: #006847; /* Mexican green */
```

---

## Success Metrics

After implementation, measure:
- Mobile usability score (Lighthouse)
- Time to first interaction
- User engagement (clicks on compare)
- Conversion rate (email signups)
- Bounce rate reduction

---

## Notes

1. **Keep Spanish** - All UI text remains in Spanish for Mexican market
2. **Progressive Enhancement** - Start with dark mode, add light mode as option
3. **Mobile-First** - All new components designed mobile-first
4. **Performance** - Keep bundle size in check, lazy load where possible
5. **Accessibility** - Maintain WCAG 2.1 AA compliance
