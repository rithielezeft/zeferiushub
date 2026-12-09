// Marca do sistema (padrão: Zeferius Hub; outro ambiente pode ter nome e logo próprios). O logo muda sozinho nas datas comemorativas e volta ao padrão depois.
import padrao from '../assets/brand/padrao.webp'
import natal from '../assets/brand/natal.webp'
import pascoa from '../assets/brand/pascoa.webp'
import anoNovo from '../assets/brand/ano_novo.webp'
import carnaval from '../assets/brand/carnaval.webp'
import criancas from '../assets/brand/criancas.webp'

import { useEffect, useState } from 'react'
import { DEFAULT_NAME, appName, getEnv, onEnvChange } from './env'

/** Nome do sistema neste ambiente (muda quando o admin troca em Admin → Ambiente). */
export function useBrand() {
  const [, tick] = useState(0)
  useEffect(() => onEnvChange(() => tick((n) => n + 1)), [])
  return { name: appName(), logo: getEnv().logoUrl, isDefault: appName() === DEFAULT_NAME }
}
/** @deprecated use useBrand(); mantido para textos fora de componentes */
export const BRAND_NAME = DEFAULT_NAME

export type Season = 'padrao' | 'natal' | 'ano_novo' | 'carnaval' | 'pascoa' | 'criancas'

export const SEASONS: Record<Season, { label: string; src: string; period: string }> = {
  padrao: { label: 'Padrão', src: padrao, period: 'Fora das datas comemorativas' },
  carnaval: { label: 'Carnaval', src: carnaval, period: 'Da sexta antes do Carnaval à Quarta-feira de Cinzas' },
  pascoa: { label: 'Páscoa', src: pascoa, period: 'Semana Santa até a segunda depois da Páscoa' },
  criancas: { label: 'Dia das Crianças', src: criancas, period: '1º a 12 de outubro' },
  natal: { label: 'Natal', src: natal, period: '1º a 25 de dezembro' },
  ano_novo: { label: 'Ano Novo', src: anoNovo, period: '26 de dezembro a 6 de janeiro' },
}

/** Domingo de Páscoa (algoritmo de Meeus/Jones/Butcher, calendário gregoriano). */
export function easter(year: number): Date {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3)
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451)
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1
  return new Date(year, month - 1, day)
}

const dayDiff = (a: Date, b: Date) => Math.round((Date.UTC(a.getFullYear(), a.getMonth(), a.getDate()) - Date.UTC(b.getFullYear(), b.getMonth(), b.getDate())) / 86400000)

/** Qual logo usar numa data (no fuso de quem está usando). */
export function seasonFor(date = new Date()): Season {
  const m = date.getMonth() + 1, d = date.getDate()
  if ((m === 12 && d >= 26) || (m === 1 && d <= 6)) return 'ano_novo'
  if (m === 12 && d <= 25) return 'natal'
  if (m === 10 && d <= 12) return 'criancas'
  const toEaster = dayDiff(date, easter(date.getFullYear()))
  if (toEaster >= -7 && toEaster <= 1) return 'pascoa'
  if (toEaster >= -51 && toEaster <= -46) return 'carnaval' // sexta antes do Carnaval (−51) até a Quarta de Cinzas (−46)
  return 'padrao'
}

/** Logo num selo escuro (a arte foi feita para fundo preto). */
export function BrandLogo({ size = 40, season, className = '' }: { size?: number; season?: Season; className?: string }) {
  const brand = useBrand()
  const s = SEASONS[season ?? seasonFor()]
  // ambiente com logo próprio: usa o logo dele (os comemorativos são da marca padrão)
  if (brand.logo && !season) {
    return (
      <span className={`inline-flex shrink-0 items-center justify-center overflow-hidden bg-white ring-1 ring-slate-200 ${className}`} style={{ width: size, height: size, borderRadius: Math.round(size * 0.24) }}>
        <img src={brand.logo} alt={brand.name} width={size} height={size} className="h-full w-full object-contain" />
      </span>
    )
  }
  // logo padrão é sem fundo; os comemorativos foram feitos para fundo preto
  if ((season ?? seasonFor()) === 'padrao') {
    return (
      <span className={`inline-flex shrink-0 items-center justify-center ${className.replace(/\bshadow-\S+/g, '')}`} style={{ width: size, height: size }}>
        <img src={s.src} alt={brand.name} width={size} height={size} className="h-full w-full object-contain drop-shadow-sm" />
      </span>
    )
  }
  return (
    <span className={`inline-flex shrink-0 overflow-hidden bg-black shadow-sm ring-1 ring-black/10 ${className}`} style={{ width: size, height: size, borderRadius: Math.round(size * 0.24) }}>
      <img src={s.src} alt={`${brand.name}${season && season !== 'padrao' ? ` — ${s.label}` : ''}`} width={size} height={size} className="h-full w-full object-cover" />
    </span>
  )
}

/** Logo + nome. */
export function BrandMark({ size = 36, textClass = 'text-lg' }: { size?: number; textClass?: string }) {
  const brand = useBrand()
  if (!brand.isDefault) {
    return (
      <span className="inline-flex min-w-0 items-center gap-2.5">
        <BrandLogo size={size} />
        <span className={`truncate font-semibold tracking-tight ${textClass}`} data-testid="brand-name">{brand.name}</span>
      </span>
    )
  }
  return (
    <span className="inline-flex items-center gap-2.5">
      <BrandLogo size={size} />
      <span className={`font-semibold tracking-tight ${textClass}`} data-testid="brand-name">Zeferius <span className="bg-gradient-to-r from-fuchsia-600 via-orange-500 to-violet-600 bg-clip-text text-transparent">Hub</span></span>
    </span>
  )
}
