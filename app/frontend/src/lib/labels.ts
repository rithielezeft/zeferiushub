import { brl } from './format'
import { barcodeModules, smartBarcodeSvg } from './barcode'

/** Modelo de etiqueta. Folha: página A4/Carta com colunas × linhas. Rolo: impressora térmica, cada linha do rolo é uma "página". */
export interface LabelTemplate {
  id: string; group: string; name: string
  kind: 'sheet' | 'roll'
  pageW?: number; pageH?: number      // folha (mm)
  cols: number; rows?: number         // rows só na folha
  w: number; h: number                // etiqueta (mm)
  gapX: number; gapY: number          // espaço entre etiquetas (mm)
  top: number; left: number           // margens da folha / laterais do rolo (mm)
  tag?: boolean                       // tag de roupa (vertical, com picote/furo em cima)
  logo?: boolean                      // tag com logotipo
  cut?: boolean                       // folha comum: linhas para recortar
  gondola?: boolean                   // etiqueta de gôndola/prateleira: preço bem grande
  layout?: LabelLayout                // layout que este modelo usa quando o layout escolhido é "Automático"
}

/** Como o conteúdo é arrumado dentro da etiqueta (vale para qualquer modelo). */
export type LabelLayout = 'auto' | 'preco' | 'codigo' | 'lado' | 'simples' | 'balanca' | 'joia' | 'tag' | 'gondola' | 'adesivo' | 'tagGrade'
export const LABEL_LAYOUTS: { id: LabelLayout; name: string; desc: string }[] = [
  { id: 'auto', name: 'Automático', desc: 'O sistema arruma conforme o tamanho da etiqueta' },
  { id: 'preco', name: 'Preço em destaque', desc: 'Preço grande no meio, nome em cima e código pequeno' },
  { id: 'codigo', name: 'Código de barras grande', desc: 'Para conferir e vender pelo leitor: barras altas e número' },
  { id: 'lado', name: 'Lado a lado', desc: 'Código de barras à esquerda, nome e preço à direita' },
  { id: 'simples', name: 'Só nome e preço', desc: 'Sem código de barras, letras grandes' },
  { id: 'balanca', name: 'Preço por kg / unidade', desc: 'Nome, preço e “por kg” ou “un.”, como em mercado e padaria' },
  { id: 'joia', name: 'Joia (rabicho)', desc: 'Preço numa aba e código na outra; o meio fica livre para dobrar' },
  { id: 'tag', name: 'Tag de roupa', desc: 'Vertical, com furo, tamanho em destaque' },
  { id: 'adesivo', name: 'Adesivo de loja', desc: 'Centralizado: código de barras, referência, NOME - TAM. e preço por unidade, para colar na tag da marca' },
  { id: 'tagGrade', name: 'Tag com grade de tamanhos', desc: 'Tag inteira: logo, grade de tamanhos com o da peça marcado, código, preço e aviso de troca' },
  { id: 'gondola', name: 'Gôndola', desc: 'Preço bem grande, com reais e centavos separados' },
]
const A4 = { pageW: 210, pageH: 297 }
const LETTER = { pageW: 215.9, pageH: 279.4 }
/** Folha com as etiquetas centralizadas (margens calculadas). */
const sheet = (page: { pageW: number; pageH: number }, cols: number, rows: number, w: number, h: number, gapX = 0, gapY = 0) => ({
  kind: 'sheet' as const, ...page, cols, rows, w, h, gapX, gapY,
  left: Math.round(((page.pageW - cols * w - (cols - 1) * gapX) / 2) * 100) / 100,
  top: Math.round(((page.pageH - rows * h - (rows - 1) * gapY) / 2) * 100) / 100,
})

export const LABEL_TEMPLATES: LabelTemplate[] = [
  // Rolo térmico (Zebra, Elgin, Argox, Tanca…)
  { id: 'r-50x25-2', group: 'Rolo térmico', name: 'Etiqueta 50 × 25 mm, 2 colunas', kind: 'roll', cols: 2, w: 50, h: 25, gapX: 2, gapY: 0, top: 0, left: 1 },
  { id: 'r-40x25-2', group: 'Rolo térmico', name: 'Etiqueta 40 × 25 mm, 2 colunas', kind: 'roll', cols: 2, w: 40, h: 25, gapX: 2, gapY: 0, top: 0, left: 1 },
  { id: 'r-33x21-3', group: 'Rolo térmico', name: 'Etiqueta 33 × 21 mm, 3 colunas', kind: 'roll', cols: 3, w: 33, h: 21, gapX: 2, gapY: 0, top: 0, left: 1 },
  { id: 'r-30x20-3', group: 'Rolo térmico', name: 'Etiqueta 30 × 20 mm, 3 colunas', kind: 'roll', cols: 3, w: 30, h: 20, gapX: 2, gapY: 0, top: 0, left: 1 },
  { id: 'r-40x60-2-tag', group: 'Rolo térmico', name: 'Tag 40 × 60 mm, 2 colunas, 1 picote', kind: 'roll', cols: 2, w: 40, h: 60, gapX: 2, gapY: 0, top: 0, left: 1, tag: true },
  { id: 'r-40x60-2-tag-logo', group: 'Rolo térmico', name: 'Tag 40 × 60 mm, 2 colunas, 1 picote, com logotipo', kind: 'roll', cols: 2, w: 40, h: 60, gapX: 2, gapY: 0, top: 0, left: 1, tag: true, logo: true },
  { id: 'r-33x60-3-tag', group: 'Rolo térmico', name: 'Tag 33 × 60 mm, 3 colunas, 1 picote', kind: 'roll', cols: 3, w: 33, h: 60, gapX: 2, gapY: 0, top: 0, left: 1, tag: true },
  { id: 'r-35x60-3', group: 'Rolo térmico', name: 'Tag 35 × 60 mm, 3 colunas', kind: 'roll', cols: 3, w: 35, h: 60, gapX: 2, gapY: 0, top: 0, left: 1, tag: true },
  { id: 'r-50x30-1', group: 'Rolo térmico', name: 'Etiqueta 50 × 30 mm, 1 coluna (gôndola/arara)', kind: 'roll', cols: 1, w: 50, h: 30, gapX: 0, gapY: 0, top: 0, left: 1 },
  { id: 'r-60x40-1', group: 'Rolo térmico', name: 'Etiqueta 60 × 40 mm, 1 coluna', kind: 'roll', cols: 1, w: 60, h: 40, gapX: 0, gapY: 0, top: 0, left: 1 },
  { id: 'r-100x50-1', group: 'Rolo térmico', name: 'Etiqueta 100 × 50 mm, 1 coluna', kind: 'roll', cols: 1, w: 100, h: 50, gapX: 0, gapY: 0, top: 0, left: 1 },
  { id: 'r-34x23-3', group: 'Rolo térmico', name: 'Etiqueta 34 × 23 mm, 3 colunas', kind: 'roll', cols: 3, w: 34, h: 23, gapX: 2.5, gapY: 0, top: 0, left: 1 },
  { id: 'r-25x15-4', group: 'Rolo térmico', name: 'Etiqueta 25 × 15 mm, 4 colunas (mini)', kind: 'roll', cols: 4, w: 25, h: 15, gapX: 2, gapY: 0, top: 0, left: 1 },
  { id: 'r-40x40-1', group: 'Rolo térmico', name: 'Etiqueta 40 × 40 mm, 1 coluna', kind: 'roll', cols: 1, w: 40, h: 40, gapX: 0, gapY: 0, top: 0, left: 1 },
  { id: 'r-60x30-1', group: 'Rolo térmico', name: 'Etiqueta 60 × 30 mm, 1 coluna', kind: 'roll', cols: 1, w: 60, h: 30, gapX: 0, gapY: 0, top: 0, left: 1 },
  { id: 'r-35x50-2-tag', group: 'Rolo térmico', name: 'Tag 35 × 50 mm, 2 colunas', kind: 'roll', cols: 2, w: 35, h: 50, gapX: 2, gapY: 0, top: 0, left: 1, tag: true },
  { id: 'r-50x80-1-tag', group: 'Rolo térmico', name: 'Tag 50 × 80 mm, 1 coluna (roupa grande, calçado)', kind: 'roll', cols: 1, w: 50, h: 80, gapX: 0, gapY: 0, top: 0, left: 1, tag: true, logo: true },
  { id: 'r-100x30-gondola', group: 'Rolo térmico', name: 'Gôndola 100 × 30 mm, 1 coluna (preço grande)', kind: 'roll', cols: 1, w: 100, h: 30, gapX: 0, gapY: 0, top: 0, left: 1, gondola: true },
  { id: 'r-40x30-2', group: 'Rolo térmico', name: 'Etiqueta 40 × 30 mm, 2 colunas', kind: 'roll', cols: 2, w: 40, h: 30, gapX: 2, gapY: 0, top: 0, left: 1 },
  { id: 'r-50x30-2', group: 'Rolo térmico', name: 'Etiqueta 50 × 30 mm, 2 colunas', kind: 'roll', cols: 2, w: 50, h: 30, gapX: 2, gapY: 0, top: 0, left: 1 },
  { id: 'r-50x40-2', group: 'Rolo térmico', name: 'Etiqueta 50 × 40 mm, 2 colunas', kind: 'roll', cols: 2, w: 50, h: 40, gapX: 2, gapY: 0, top: 0, left: 1 },
  { id: 'r-50x40-1', group: 'Rolo térmico', name: 'Etiqueta 50 × 40 mm, 1 coluna', kind: 'roll', cols: 1, w: 50, h: 40, gapX: 0, gapY: 0, top: 0, left: 1 },
  { id: 'r-30x15-3', group: 'Rolo térmico', name: 'Etiqueta 30 × 15 mm, 3 colunas (mini)', kind: 'roll', cols: 3, w: 30, h: 15, gapX: 2, gapY: 0, top: 0, left: 1 },
  { id: 'r-60x50-1', group: 'Rolo térmico', name: 'Etiqueta 60 × 50 mm, 1 coluna', kind: 'roll', cols: 1, w: 60, h: 50, gapX: 0, gapY: 0, top: 0, left: 1 },
  { id: 'r-70x30-1', group: 'Rolo térmico', name: 'Etiqueta 70 × 30 mm, 1 coluna', kind: 'roll', cols: 1, w: 70, h: 30, gapX: 0, gapY: 0, top: 0, left: 1, layout: 'lado' },
  { id: 'r-75x50-1', group: 'Rolo térmico', name: 'Etiqueta 75 × 50 mm, 1 coluna', kind: 'roll', cols: 1, w: 75, h: 50, gapX: 0, gapY: 0, top: 0, left: 1 },
  { id: 'r-80x40-1', group: 'Rolo térmico', name: 'Etiqueta 80 × 40 mm, 1 coluna', kind: 'roll', cols: 1, w: 80, h: 40, gapX: 0, gapY: 0, top: 0, left: 1, layout: 'lado' },
  { id: 'r-100x40-gondola', group: 'Rolo térmico', name: 'Gôndola 100 × 40 mm, 1 coluna (preço grande)', kind: 'roll', cols: 1, w: 100, h: 40, gapX: 0, gapY: 0, top: 0, left: 1, gondola: true },
  { id: 'r-100x75-1', group: 'Rolo térmico', name: 'Etiqueta 100 × 75 mm, 1 coluna', kind: 'roll', cols: 1, w: 100, h: 75, gapX: 0, gapY: 0, top: 0, left: 1, layout: 'preco' },
  { id: 'r-100x100-1', group: 'Rolo térmico', name: 'Etiqueta 100 × 100 mm, 1 coluna', kind: 'roll', cols: 1, w: 100, h: 100, gapX: 0, gapY: 0, top: 0, left: 1, layout: 'preco' },
  { id: 'r-100x150-1', group: 'Rolo térmico', name: 'Etiqueta 100 × 150 mm, 1 coluna (grande / caixa)', kind: 'roll', cols: 1, w: 100, h: 150, gapX: 0, gapY: 0, top: 0, left: 1, layout: 'preco' },
  { id: 'r-joia-92x10', group: 'Rolo térmico', name: 'Joia (rabicho) 92 × 10 mm', kind: 'roll', cols: 1, w: 92, h: 10, gapX: 0, gapY: 0, top: 0, left: 2, layout: 'joia' },
  { id: 'r-joia-95x12', group: 'Rolo térmico', name: 'Joia (rabicho) 95 × 12 mm', kind: 'roll', cols: 1, w: 95, h: 12, gapX: 0, gapY: 0, top: 0, left: 2, layout: 'joia' },
  { id: 'r-40x70-2-tag', group: 'Rolo térmico', name: 'Tag 40 × 70 mm, 2 colunas, 1 picote', kind: 'roll', cols: 2, w: 40, h: 70, gapX: 2, gapY: 0, top: 0, left: 1, tag: true },
  { id: 'r-30x50-3-tag', group: 'Rolo térmico', name: 'Tag 30 × 50 mm, 3 colunas', kind: 'roll', cols: 3, w: 30, h: 50, gapX: 2, gapY: 0, top: 0, left: 1, tag: true },
  { id: 'r-50x90-1-grade', group: 'Rolo térmico', name: 'Tag com grade de tamanhos 50 × 90 mm, 1 coluna', kind: 'roll', cols: 1, w: 50, h: 90, gapX: 0, gapY: 0, top: 0, left: 1, tag: true, layout: 'tagGrade' },
  { id: 'r-40x70-2-grade', group: 'Rolo térmico', name: 'Tag com grade de tamanhos 40 × 70 mm, 2 colunas', kind: 'roll', cols: 2, w: 40, h: 70, gapX: 2, gapY: 0, top: 0, left: 1, tag: true, layout: 'tagGrade' },
  { id: 'r-40x25-2-adesivo', group: 'Rolo térmico', name: 'Adesivo para colar na tag 40 × 25 mm, 2 colunas', kind: 'roll', cols: 2, w: 40, h: 25, gapX: 2, gapY: 0, top: 0, left: 1, layout: 'adesivo' },
  { id: 'r-50x30-1-adesivo', group: 'Rolo térmico', name: 'Adesivo para colar na tag 50 × 30 mm, 1 coluna', kind: 'roll', cols: 1, w: 50, h: 30, gapX: 0, gapY: 0, top: 0, left: 1, layout: 'adesivo' },
  { id: 'r-cupom-58', group: 'Rolo térmico', name: 'Impressora de cupom 58 mm (etiqueta 48 × 30 mm)', kind: 'roll', cols: 1, w: 48, h: 30, gapX: 0, gapY: 0, top: 0, left: 5 },
  { id: 'r-cupom-80', group: 'Rolo térmico', name: 'Impressora de cupom 80 mm (etiqueta 72 × 40 mm)', kind: 'roll', cols: 1, w: 72, h: 40, gapX: 0, gapY: 0, top: 0, left: 4 },
  // Folha A4 Pimaco
  { id: 'p-a4263', group: 'Folha A4 (Pimaco)', name: 'Pimaco A4263 (14 por folha · 99 × 38,1 mm)', kind: 'sheet', ...A4, cols: 2, rows: 7, w: 99, h: 38.1, gapX: 2.7, gapY: 0, top: 15.15, left: 4.65 },
  { id: 'p-a4260', group: 'Folha A4 (Pimaco)', name: 'Pimaco A4260 (21 por folha · 63,5 × 38,1 mm)', kind: 'sheet', ...A4, cols: 3, rows: 7, w: 63.5, h: 38.1, gapX: 2.5, gapY: 0, top: 15.15, left: 7.25 },
  { id: 'p-a4262', group: 'Folha A4 (Pimaco)', name: 'Pimaco A4262 (22 por folha · 99 × 25,4 mm)', kind: 'sheet', ...A4, cols: 2, rows: 11, w: 99, h: 25.4, gapX: 2.7, gapY: 0, top: 8.8, left: 4.65 },
  { id: 'p-a4256', group: 'Folha A4 (Pimaco)', name: 'Pimaco A4256 (33 por folha · 63,5 × 25,4 mm)', kind: 'sheet', ...A4, cols: 3, rows: 11, w: 63.5, h: 25.4, gapX: 2.5, gapY: 0, top: 8.8, left: 7.25 },
  { id: 'p-a4251', group: 'Folha A4 (Pimaco)', name: 'Pimaco A4251 (65 por folha · 38,2 × 21,2 mm)', kind: 'sheet', ...A4, cols: 5, rows: 13, w: 38.2, h: 21.2, gapX: 2.4, gapY: 0, top: 10.7, left: 4.7 },
  { id: 'p-a4248', group: 'Folha A4 (Pimaco)', name: 'Pimaco A4248 (96 por folha · 31 × 17 mm)', kind: 'sheet', ...A4, cols: 6, rows: 16, w: 31, h: 17, gapX: 2, gapY: 0, top: 12.5, left: 7 },
  { id: 'p-a4249', group: 'Folha A4 (Pimaco)', name: 'Pimaco A4249 (126 por folha · 26 × 15 mm)', kind: 'sheet', ...A4, cols: 7, rows: 18, w: 26, h: 15, gapX: 1.9, gapY: 0, top: 13.5, left: 8.3 },
  { id: 'p-a4261', group: 'Folha A4 (Pimaco)', name: 'Pimaco A4261 (18 por folha · 63,5 × 46,6 mm)', ...sheet(A4, 3, 6, 63.5, 46.6, 2.5) },
  { id: 'p-a4264', group: 'Folha A4 (Pimaco)', name: 'Pimaco A4264 (12 por folha · 63,5 × 72 mm)', ...sheet(A4, 3, 4, 63.5, 72, 2.5) },
  { id: 'p-a4265', group: 'Folha A4 (Pimaco)', name: 'Pimaco A4265 (8 por folha · 99,1 × 67,7 mm)', ...sheet(A4, 2, 4, 99.1, 67.7, 2.5) },
  { id: 'p-a4268', group: 'Folha A4 (Pimaco)', name: 'Pimaco A4268 (2 por folha · 199,9 × 143,5 mm)', ...sheet(A4, 1, 2, 199.9, 143.5) },
  { id: 'p-a4267', group: 'Folha A4 (Pimaco)', name: 'Pimaco A4267 (1 por folha · 199,9 × 288,5 mm)', ...sheet(A4, 1, 1, 199.9, 288.5), gondola: true },
  // Folha Carta Pimaco
  { id: 'p-6180', group: 'Folha Carta (Pimaco)', name: 'Pimaco 6180 (30 por folha · 66,7 × 25,4 mm)', kind: 'sheet', ...LETTER, cols: 3, rows: 10, w: 66.7, h: 25.4, gapX: 3.17, gapY: 0, top: 12.7, left: 4.76 },
  { id: 'p-6187', group: 'Folha Carta (Pimaco)', name: 'Pimaco 6187 (80 por folha · 44,45 × 12,7 mm)', kind: 'sheet', ...LETTER, cols: 4, rows: 20, w: 44.45, h: 12.7, gapX: 7.62, gapY: 0, top: 12.7, left: 7.62 },
  { id: 'p-6181', group: 'Folha Carta (Pimaco)', name: 'Pimaco 6181 (20 por folha · 101,6 × 25,4 mm)', ...sheet(LETTER, 2, 10, 101.6, 25.4, 4.8) },
  { id: 'p-6182', group: 'Folha Carta (Pimaco)', name: 'Pimaco 6182 (14 por folha · 101,6 × 33,9 mm)', ...sheet(LETTER, 2, 7, 101.6, 33.9, 4.8) },
  { id: 'p-6183', group: 'Folha Carta (Pimaco)', name: 'Pimaco 6183 (10 por folha · 101,6 × 50,8 mm)', ...sheet(LETTER, 2, 5, 101.6, 50.8, 4.8) },
  { id: 'p-6184', group: 'Folha Carta (Pimaco)', name: 'Pimaco 6184 (6 por folha · 101,6 × 84,7 mm)', ...sheet(LETTER, 2, 3, 101.6, 84.7, 4.8) },
  // Folha comum para recortar
  { id: 'a4-gondola-24', group: 'Papel A4 comum (gôndola e recorte)', name: 'Papel A4 normal para gôndola (24 por folha · 70 × 37 mm)', kind: 'sheet', ...A4, cols: 3, rows: 8, w: 70, h: 37.12, gapX: 0, gapY: 0, top: 0, left: 0, cut: true, gondola: true },
  { id: 'a4-gondola-faixa', group: 'Papel A4 comum (gôndola e recorte)', name: 'Faixa de gôndola (8 por folha · 210 × 37 mm)', kind: 'sheet', ...A4, cols: 1, rows: 8, w: 210, h: 37.12, gapX: 0, gapY: 0, top: 0, left: 0, cut: true, gondola: true },
  { id: 'a4-gondola-8', group: 'Papel A4 comum (gôndola e recorte)', name: 'Preço grande (8 por folha · 105 × 74 mm)', kind: 'sheet', ...A4, cols: 2, rows: 4, w: 105, h: 74.25, gapX: 0, gapY: 0, top: 0, left: 0, cut: true, gondola: true },
  { id: 'a4-gondola-4', group: 'Papel A4 comum (gôndola e recorte)', name: 'Placa de preço (4 por folha · 105 × 148 mm)', kind: 'sheet', ...A4, cols: 2, rows: 2, w: 105, h: 148.5, gapX: 0, gapY: 0, top: 0, left: 0, cut: true, gondola: true },
  { id: 'a4-cartaz-1', group: 'Papel A4 comum (gôndola e recorte)', name: 'Cartaz de oferta (1 por folha · A4 inteira)', kind: 'sheet', ...A4, cols: 1, rows: 1, w: 210, h: 297, gapX: 0, gapY: 0, top: 0, left: 0, gondola: true },
  { id: 'a4-recorte-40', group: 'Papel A4 comum (gôndola e recorte)', name: 'Recortar 40 por folha (52,5 × 29,7 mm)', kind: 'sheet', ...A4, cols: 4, rows: 10, w: 52.5, h: 29.7, gapX: 0, gapY: 0, top: 0, left: 0, cut: true },
  { id: 'a4-recorte-65', group: 'Papel A4 comum (gôndola e recorte)', name: 'Recortar 65 por folha (42 × 22,8 mm)', kind: 'sheet', ...A4, cols: 5, rows: 13, w: 42, h: 22.8, gapX: 0, gapY: 0, top: 0, left: 0, cut: true },
]

export interface LabelOptions {
  name: boolean; price: boolean; barcode: boolean; code: boolean; store: boolean; brand: boolean; attrs: boolean; outline: boolean
  oldPrice?: boolean
  layout?: LabelLayout                // 'auto' = o do modelo
  rotate?: boolean                    // girar o conteúdo 90° (impressora que puxa a etiqueta de lado)
  dx?: number; dy?: number            // ajuste fino da posição (mm), para alinhar com o papel
  unit?: string                       // texto do layout "por kg / unidade" (ex.: kg, un., 100 g)
  suffix?: string                     // adesivo de loja: depois do preço (ex.: UN)
  sizes?: string                      // tag com grade: tamanhos, uma linha da grade por linha (ex.: "P M G")
  footer?: string                     // tag com grade: aviso no pé (troca)
  dateLine?: boolean                  // tag com grade: linha para a data ___/___/___
}
export const DEFAULT_SIZES = 'P M G\n1 2 3 4 6\n8 10 12 14 16'
export const DEFAULT_FOOTER = 'Trocas somente com esta etiqueta fixada na peça.'
export const LABEL_OPTIONS_DEFAULT: LabelOptions = { name: true, price: true, barcode: true, code: true, store: false, brand: false, attrs: true, outline: false, layout: 'auto', rotate: false, dx: 0, dy: 0, unit: 'kg', suffix: 'UN', sizes: DEFAULT_SIZES, footer: DEFAULT_FOOTER, dateLine: true }

/** Layout que vale de fato para este modelo. */
export function layoutFor(t: LabelTemplate, o: LabelOptions): LabelLayout {
  if (o.layout && o.layout !== 'auto') return o.layout
  if (t.layout) return t.layout
  return t.tag ? 'tag' : t.gondola ? 'gondola' : 'auto'
}

export interface LabelItem { name: string; price: number; code: string; brand?: string | null; attrs?: string; variant?: string | null; base?: string; ref?: string }

export const perPage = (t: LabelTemplate) => t.kind === 'sheet' ? t.cols * (t.rows ?? 1) : t.cols
export const rollWidth = (t: LabelTemplate) => t.left * 2 + t.cols * t.w + (t.cols - 1) * t.gapX

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string))

/** Conteúdo de uma etiqueta, com tamanhos de letra calculados pelo tamanho dela. */
function labelHtml(it: LabelItem | null, t: LabelTemplate, o: LabelOptions, store: { name: string; logo?: string | null }) {
  if (!it) return '<div class="l empty"></div>'
  const small = Math.min(t.w, t.h)
  const tiny = t.h < 19 || t.w < 28
  const tag = layoutFor(t, o) === 'tag'
  // pontos tipográficos proporcionais à etiqueta
  const fName = tag ? Math.min(9, t.w * 0.2) : tiny ? Math.max(5, t.h * 0.33) : Math.min(11, Math.max(6, small * 0.27))
  const fPrice = tag ? Math.min(16, t.w * 0.38) : tiny ? Math.max(6.5, t.h * 0.45) : Math.min(26, Math.max(8, small * 0.48))
  const barH = tag ? 13 : tiny ? Math.max(5, t.h * 0.34) : Math.min(16, t.h * 0.34)
  // código legível: no mínimo ~0,19 mm por barra
  const fits = t.w - 3 >= barcodeModules(it.code) * 0.19
  const showBar = o.barcode && fits
  const attrs = o.attrs && it.attrs ? `<div class="at" style="font-size:${fName * 0.85}pt">${esc(it.attrs)}</div>` : ''
  const brand = o.brand && it.brand ? `<div class="br" style="font-size:${fName * 0.8}pt">${esc(it.brand)}</div>` : ''
  const nameH = `<div class="nm ${tiny ? 'one' : ''}" style="font-size:${fName}pt">${esc(it.name)}</div>`
  const priceH = o.price ? `<div class="pr" style="font-size:${fPrice}pt">${esc(brl(Number(it.price)))}</div>` : ''
  const barH_ = showBar ? `<div class="bc" style="height:${barH}mm">${smartBarcodeSvg(it.code, 50).replace('<svg ', '<svg width="100%" height="100%" ')}</div>` : ''
  const codeH = o.code ? `<div class="cd" style="font-size:${Math.max(4.5, fName * 0.72)}pt">${esc(it.code)}</div>` : ''
  const lay = layoutFor(t, o)
  const bar = (hmm: number, wcss = '100%') => (o.barcode && fits ? `<div class="bc" style="height:${hmm}mm;width:${wcss}">${smartBarcodeSvg(it.code, 50).replace('<svg ', '<svg width="100%" height="100%" ')}</div>` : '')
  const priceTxt = esc(brl(Number(it.price)))
  /** maior letra (pt) que cabe: altura disponível (mm) e largura disponível para n caracteres */
  const fitPt = (hmm: number, wmm: number, chars: number) => Math.max(5, Math.min(hmm * 2.6, (wmm * 2.83) / (Math.max(chars, 3) * 0.58)))
  const innerW = t.w - 2 * Math.min(2.2, t.w * 0.05)
  const store_ = o.store ? `<div class="st" style="font-size:${Math.max(5, fName * 0.75)}pt">${esc(store.name)}</div>` : ''
  if (lay === 'preco') {
    const big = fitPt(t.h * (o.barcode && fits ? 0.36 : 0.5), innerW, priceTxt.length)
    return `<div class="l lp">${store_}${brand}${o.name ? `<div class="nm c" style="font-size:${Math.min(fName * 1.15, 16)}pt">${esc(it.name)}</div>` : ''}${attrs}
      <div class="grow"></div>${o.price ? `<div class="pr c" style="font-size:${big}pt">${priceTxt}</div>` : ''}<div class="grow"></div>
      ${t.h >= 24 ? bar(Math.min(14, t.h * 0.2), '80%') : ''}${codeH ? `<div class="c">${codeH}</div>` : ''}</div>`
  }
  if (lay === 'codigo') {
    const bh = Math.max(5, Math.min(28, t.h * (o.name || o.price ? 0.5 : 0.7)))
    const one = `<div class="nm one" style="font-size:${fName}pt">${esc(it.name)}</div>`
    return `<div class="l lc">${store_}${brand}${o.name ? one : ''}<div class="grow"></div>${bar(bh)}
      <div class="row">${o.code ? `<div class="cd" style="font-size:${Math.max(5, fName * 0.85)}pt">${esc(it.code)}</div>` : '<span></span>'}${o.price ? `<div class="pr" style="font-size:${Math.min(fName * 1.3, 14)}pt">${priceTxt}</div>` : ''}</div></div>`
  }
  if (lay === 'lado') {
    const leftW = o.barcode && fits ? 0.5 : 0
    const big = fitPt(t.h * 0.42, innerW * (1 - leftW) - 1.5, priceTxt.length)
    return `<div class="l ls">
      ${leftW ? `<div class="lsl">${bar(Math.max(5, t.h * 0.62))}${codeH}</div>` : ''}
      <div class="lsr">${store_}${brand}${o.name ? `<div class="nm" style="font-size:${fName}pt">${esc(it.name)}</div>` : ''}${attrs}<div class="grow"></div>${o.price ? `<div class="pr" style="font-size:${big}pt">${priceTxt}</div>` : ''}${leftW ? '' : codeH}</div>
    </div>`
  }
  if (lay === 'simples') {
    const big = fitPt(t.h * 0.42, innerW, priceTxt.length)
    return `<div class="l lp">${store_}${brand}${o.name ? `<div class="nm c" style="font-size:${Math.min(fName * 1.35, 20)}pt">${esc(it.name)}</div>` : ''}${attrs}<div class="grow"></div>${o.price ? `<div class="pr c" style="font-size:${big}pt">${priceTxt}</div>` : ''}<div class="grow"></div></div>`
  }
  if (lay === 'balanca') {
    const unit = esc((o.unit || 'kg').trim().slice(0, 8))
    const big = fitPt(t.h * 0.4, innerW * 0.78, priceTxt.length)
    return `<div class="l">${store_}${brand}${o.name ? `<div class="nm" style="font-size:${Math.min(fName * 1.2, 16)}pt">${esc(it.name)}</div>` : ''}${attrs}<div class="grow"></div>
      ${o.price ? `<div class="pu"><span class="pr" style="font-size:${big}pt">${priceTxt}</span><span class="un" style="font-size:${Math.max(6, big * 0.32)}pt">/${unit}</span></div>` : ''}
      ${t.h >= 28 ? bar(Math.min(10, t.h * 0.18), '70%') : ''}${t.h >= 22 ? codeH : ''}</div>`
  }
  if (lay === 'adesivo') {
    // como o adesivo de balança/loja colado na tag da marca: tudo centralizado, letra de máquina, maiúsculas
    const label = `${(it.variant && it.base ? it.base : it.name).toUpperCase()}${it.variant ? ` - TAM.${it.variant.toUpperCase()}` : ''}`
    const suf = (o.suffix ?? 'UN').trim()
    const pTxt = `${brl(Number(it.price))}${suf ? `/${suf.toUpperCase()}` : ''}`
    const fTxt = Math.max(5, Math.min(9, (innerW * 2.83) / (Math.max(label.length, 14) * 0.62)))
    const fP = Math.max(6, Math.min(13, (innerW * 2.83) / (pTxt.length * 0.62), t.h * 0.5))
    const top = [o.store ? store.name : '', o.brand && it.brand ? it.brand : ''].filter(Boolean).join(' · ')
    return `<div class="l ad">${top ? `<div class="br c" style="font-size:${Math.max(4.5, fTxt * 0.85)}pt;line-height:1.1">${esc(top)}</div>` : ''}${bar(Math.max(5, Math.min(12, t.h * (top ? 0.24 : 0.3))), '72%')}
      ${o.code || it.ref ? `<div class="mono" style="font-size:${Math.max(5, fTxt * 0.95)}pt">${esc(it.ref || it.code)}</div>` : ''}
      ${o.name ? `<div class="mono nm2" style="font-size:${fTxt}pt">${esc(label)}</div>` : ''}${attrs}
      <div class="grow"></div>${o.price ? `<div class="mono pr2" style="font-size:${fP}pt">${esc(pTxt)}</div>` : ''}<div class="grow"></div></div>`
  }
  if (lay === 'tagGrade') {
    // tag completa: furo, logo/nome da loja, grade de tamanhos com o da peça preenchido, quadro com código e preço, aviso de troca
    const cur = (it.variant ?? '').trim().toUpperCase().replace(/^TAM\.?\s*/, '')
    const rows = (o.sizes ?? DEFAULT_SIZES).split(/\n/).map((r) => r.split(/[\s,;]+/).filter(Boolean)).filter((r) => r.length)
    const maxCols = Math.max(1, ...rows.map((r) => r.length))
    const dia = Math.min((t.w - 4) / maxCols - 0.8, t.h * (t.h < 75 ? 0.064 : 0.075), 7.5)
    const grid = rows.map((r) => `<div class="gr">${r.map((sz) => {
      const on = sz.toUpperCase() === cur
      return `<span class="cir${on ? ' on' : ''}" style="width:${dia}mm;height:${dia}mm;font-size:${Math.max(4.5, dia * (sz.length > 2 ? 1.05 : 1.45))}pt">${esc(sz)}</span>`
    }).join('')}</div>`).join('')
    const nm = `${(it.variant && it.base ? it.base : it.name).toUpperCase()}${it.variant ? ` - TAM.${it.variant.toUpperCase()}` : ''}`
    const suf = (o.suffix ?? 'UN').trim()
    const pTxt = `${brl(Number(it.price))}${suf ? `/${suf.toUpperCase()}` : ''}`
    const boxW = t.w - 4
    const fTxt = Math.max(4.5, Math.min(8, (boxW * 2.83) / (Math.max(nm.length, 16) * 0.62)))
    const fP = Math.max(6, Math.min(12, (boxW * 2.83) / (pTxt.length * 0.62)))
    const logoH = Math.min(14, t.h * 0.16)
    return `<div class="l tg">
      <div class="hole2"><span></span></div>
      ${store.logo ? `<img class="lg" src="${esc(store.logo)}" alt="" style="max-height:${logoH}mm">` : `<div class="st" style="font-size:${Math.min(11, t.w * 0.22)}pt">${esc(store.name)}</div>`}
      ${grid ? `<div class="grade">${grid}</div>` : ''}
      <div class="box">${bar(Math.min(9, t.h * 0.11), '78%')}
        ${o.code || it.ref ? `<div class="mono" style="font-size:${Math.max(4.5, fTxt)}pt">${esc(it.ref || it.code)}</div>` : ''}
        ${o.brand && it.brand ? `<div class="mono" style="font-size:${Math.max(4.5, fTxt * 0.9)}pt">${esc(it.brand.toUpperCase())}</div>` : ''}
        ${o.name ? `<div class="mono nm2" style="font-size:${fTxt}pt">${esc(nm)}</div>` : ''}
        ${o.price ? `<div class="mono pr2" style="font-size:${fP}pt">${esc(pTxt)}</div>` : ''}</div>
      <div class="grow"></div>
      ${(o.footer ?? DEFAULT_FOOTER).trim() ? `<div class="ft" style="font-size:${Math.max(4.5, Math.min(7, t.w * 0.15))}pt">${esc((o.footer ?? DEFAULT_FOOTER).trim())}</div>` : ''}
      ${o.dateLine !== false ? `<div class="dt" style="font-size:${Math.max(5, Math.min(9, t.w * 0.18))}pt">____/____/____</div>` : ''}
    </div>`
  }
  if (lay === 'joia') {
    // aba esquerda | rabicho (livre) | aba direita
    const hh = t.h - 1.2
    return `<div class="l lj">
      <div class="ja">${o.store || (o.brand && it.brand) ? `<div class="br" style="font-size:${Math.max(4, hh * 0.6)}pt;line-height:1">${esc(o.brand && it.brand ? it.brand : store.name)}</div>` : ''}${o.price ? `<div class="pr" style="font-size:${fitPt(hh * (o.store || (o.brand && it.brand) ? 0.45 : 0.62), t.w * 0.3 - 2, priceTxt.length)}pt">${priceTxt}</div>` : ''}${o.name ? `<div class="nm one" style="font-size:${Math.max(4.5, hh * 0.9)}pt">${esc(it.name)}</div>` : ''}</div>
      <div class="jt"></div>
      <div class="ja">${o.barcode && t.w * 0.3 - 2 >= barcodeModules(it.code) * 0.15 ? `<div class="bc" style="height:${hh * (o.code ? 0.62 : 0.95)}mm">${smartBarcodeSvg(it.code, 50).replace('<svg ', '<svg width="100%" height="100%" ')}</div>` : ''}${o.code ? `<div class="cd" style="font-size:${Math.max(4.5, hh * 0.8)}pt">${esc(it.code)}</div>` : ''}</div>
    </div>`
  }
  if (lay === 'tag') {
    // tag de roupa: nome do produto e o tamanho/variação em destaque no meio
    const tagName = it.variant && it.base ? it.base : it.name
    const size = it.variant ? `<div class="grow"></div><div class="sz" style="font-size:${Math.min(22, t.w * 0.5) * (it.variant.length > 3 ? 0.6 : 1)}pt">${esc(it.variant)}</div>` : ''
    return `<div class="l tag">
      <div class="hole"><span></span></div>
      ${t.logo && store.logo ? `<img class="logo" src="${esc(store.logo)}" alt="">` : o.store || t.logo ? `<div class="st" style="font-size:${fName * 0.85}pt">${esc(store.name)}</div>` : ''}
      ${brand}${o.name ? `<div class="nm" style="font-size:${fName}pt">${esc(tagName)}</div>` : ''}${attrs}
      ${size}<div class="grow"></div>${priceH}${barH_}${codeH}</div>`
  }
  if (lay === 'gondola') {
    // gôndola: preço ocupa o espaço; o nome em cima; código embaixo (se couber)
    const k = Math.min(t.w / 1.6, t.h)
    const gPrice = Math.max(14, Math.min(150, k * 1.15))
    const gName = Math.max(7, Math.min(40, k * 0.24))
    const [reais, cents] = brl(Number(it.price)).replace(/^R\$\s?/, '').split(',')
    const gBar = showBar && t.h >= 28 ? `<div class="bc" style="height:${Math.min(14, t.h * 0.18)}mm;width:${Math.min(60, t.w * 0.45)}mm">${smartBarcodeSvg(it.code, 50).replace('<svg ', '<svg width="100%" height="100%" ')}</div>` : ''
    return `<div class="l gd">
      ${o.store ? `<div class="st" style="font-size:${gName * 0.6}pt">${esc(store.name)}</div>` : ''}
      ${brand}${o.name ? `<div class="nm" style="font-size:${gName}pt">${esc(it.name)}</div>` : ''}${attrs}
      <div class="grow"></div>
      ${o.price ? `<div class="gp"><span class="rs" style="font-size:${gPrice * 0.3}pt">R$</span><span class="int" style="font-size:${gPrice}pt">${esc(reais)}</span><span class="ct" style="font-size:${gPrice * 0.42}pt">,${esc(cents ?? '00')}</span></div>` : ''}
      <div class="gb">${gBar}${o.code ? `<div class="cd" style="font-size:${Math.max(5, gName * 0.55)}pt">${esc(it.code)}</div>` : ''}</div>
    </div>`
  }
  if (tiny) return `<div class="l tiny">${o.store || (o.brand && it.brand) ? `<div class="br" style="font-size:${Math.max(4, fName * 0.75)}pt">${esc([o.store ? store.name : '', o.brand && it.brand ? it.brand : ''].filter(Boolean).join(' · '))}</div>` : ''}${o.name ? nameH : ''}${barH_}<div class="row">${codeH}${priceH}</div></div>`
  return `<div class="l">
      ${o.store ? `<div class="st" style="font-size:${fName * 0.75}pt">${esc(store.name)}</div>` : ''}
      ${brand}${o.name ? nameH : ''}${attrs}
      <div class="grow"></div>
      ${t.h >= 30 ? `${priceH}${barH_}${codeH}` : `<div class="row">${barH_ ? `<div class="bcw">${barH_}${codeH}</div>` : codeH}${priceH}</div>`}
    </div>`
}

/** Documento completo para imprimir (folhas ou rolo). skip = etiquetas já usadas no começo da primeira folha. */
export function labelsDocument(items: LabelItem[], t: LabelTemplate, o: LabelOptions, store: { name: string; logo?: string | null }, skip = 0, preview = false) {
  const cells: (LabelItem | null)[] = [...Array(t.kind === 'sheet' ? Math.max(0, skip) : 0).fill(null), ...items]
  const per = perPage(t)
  const pages: (LabelItem | null)[][] = []
  for (let i = 0; i < cells.length; i += per) pages.push(cells.slice(i, i + per))
  if (!pages.length) pages.push([])
  const pw = t.kind === 'sheet' ? t.pageW! : rollWidth(t)
  const ph = t.kind === 'sheet' ? t.pageH! : t.h + t.gapY
  const dx = Number(o.dx) || 0, dy = Number(o.dy) || 0
  // girar: o conteúdo é montado com largura e altura trocadas e virado 90°
  const inner = o.rotate ? { ...t, w: t.h, h: t.w } : t
  const pageHtml = (cs: (LabelItem | null)[]) => `<div class="pg">${Array.from({ length: per }, (_, k) => {
    const c = k % t.cols, r = Math.floor(k / t.cols)
    const x = t.left + c * (t.w + t.gapX) + dx, y = (t.kind === 'sheet' ? t.top : 0) + r * (t.h + t.gapY) + dy
    const body = labelHtml(cs[k] ?? null, inner, o, store)
    return `<div class="cell" style="left:${x}mm;top:${y}mm">${o.rotate ? `<div class="rot">${body}</div>` : body}</div>`
  }).join('')}</div>`
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Etiquetas</title><style>
    @page { size: ${pw}mm ${ph}mm; margin: 0; }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body { background: #fff; }
    body { font-family: Arial, Helvetica, sans-serif; color: #000; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .pg { position: relative; width: ${pw}mm; height: ${ph}mm; overflow: hidden; page-break-after: always; break-after: page; }
    .pg:last-child { page-break-after: auto; break-after: auto; }
    .cell { position: absolute; width: ${t.w}mm; height: ${t.h}mm; }
    .rot { position: absolute; left: 0; top: 0; width: ${t.h}mm; height: ${t.w}mm; transform: translateX(${t.w}mm) rotate(90deg); transform-origin: top left; }
    .c { text-align: center; } .nm.c { text-align: center; }
    .l.lp { align-items: stretch; } .lp .pr { letter-spacing: -.01em; }
    .lc .bc { margin-top: .4mm; }
    .l.ls { flex-direction: row; gap: 1.5mm; align-items: stretch; }
    .lsl { width: 50%; display: flex; flex-direction: column; justify-content: center; min-width: 0; }
    .lsr { flex: 1; display: flex; flex-direction: column; min-width: 0; }
    .pu { display: flex; align-items: baseline; gap: .6mm; white-space: nowrap; } .pu .un { font-weight: 700; }
    .l.lj { flex-direction: row; padding: .5mm 1mm; gap: 0; align-items: stretch; }
    .lj .ja { width: 30%; display: flex; flex-direction: column; justify-content: center; align-items: center; min-width: 0; overflow: hidden; }
    .l:not(.ls):not(.lj) > :not(.grow) { flex-shrink: 0; } /* nada some quando falta espaço (nome da loja, marca) */
    .mono { font-family: 'Courier New', Courier, monospace; line-height: 1.15; text-align: center; width: 100%; }
    .l.ad { align-items: center; text-align: center; padding-top: 1mm; }
    .ad .bc, .tg .bc { margin: 0 auto .4mm; }
    .nm2 { font-weight: 700; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; word-break: break-word; }
    .pr2 { font-weight: 700; white-space: nowrap; }
    .l.tg { align-items: center; text-align: center; padding-top: 0; }
    .tg .hole2 { height: ${Math.min(8, t.h * 0.09)}mm; display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
    .tg .hole2 span { width: 3mm; height: 3mm; border-radius: 50%; border: 0.3mm solid #000; }
    .tg .lg { max-width: 75%; object-fit: contain; filter: grayscale(1) contrast(1.2); margin-bottom: 1mm; }
    .tg .st { font-weight: 800; letter-spacing: .02em; margin-bottom: 1mm; }
    .grade { display: flex; flex-direction: column; align-items: center; gap: .7mm; margin: .5mm 0 1.5mm; }
    .gr { display: flex; gap: .7mm; justify-content: center; }
    .cir { display: inline-flex; align-items: center; justify-content: center; border: 0.25mm solid #000; border-radius: 50%; line-height: 1; font-weight: 600; }
    .cir.on { background: #000; color: #fff; font-weight: 800; }
    .tg .box { width: 100%; border: 0.25mm solid #000; border-radius: 1.5mm; padding: 1.2mm 1mm; display: flex; flex-direction: column; align-items: center; }
    .tg .ft { line-height: 1.2; margin-top: 1mm; } .tg .dt { margin-top: 1mm; letter-spacing: .05em; }
    .lj .jt { flex: 1; } .lj .pr { line-height: 1; } .lj .nm { width: 100%; text-align: center; } .lj .bc { margin: 0; } .lj .cd { line-height: 1; }
    .l { width: 100%; height: 100%; display: flex; flex-direction: column; padding: ${Math.min(2, t.h * 0.07)}mm ${Math.min(2.2, t.w * 0.05)}mm; overflow: hidden;
         ${o.outline || t.cut ? `outline: 0.2mm ${t.cut ? 'dashed' : 'solid'} #999; outline-offset: -0.1mm;` : ''} }
    .l.empty { outline: ${preview ? '0.2mm dotted #ccc' : 'none'}; }
    .st { text-transform: uppercase; letter-spacing: .04em; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .br { text-transform: uppercase; letter-spacing: .03em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .nm { font-weight: 700; line-height: 1.12; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; word-break: break-word; }
    .nm.one { -webkit-line-clamp: 1; white-space: nowrap; display: block; text-overflow: ellipsis; }
    .tag .nm { -webkit-line-clamp: 3; text-align: center; }
    .at { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .grow { flex: 1; min-height: 0; }
    .pr { font-weight: 800; line-height: 1; white-space: nowrap; }
    .bc { width: 100%; margin-top: .6mm; } .bc svg { display: block; }
    .cd { font-family: 'Courier New', monospace; letter-spacing: .04em; line-height: 1.1; white-space: nowrap; overflow: hidden; }
    .row { display: flex; align-items: flex-end; justify-content: space-between; gap: 1.2mm; }
    .row .pr { text-align: right; }
    .bcw { flex: 1; min-width: 0; }
    .tiny { padding: .6mm 1mm; } .tiny .bc { margin-top: .3mm; }
    .tag { align-items: center; text-align: center; padding-top: 0; }
    .tag .hole { width: 100%; height: ${Math.min(12, t.h * 0.18)}mm; flex-shrink: 0; display: flex; align-items: center; justify-content: center; border-bottom: 0.3mm dashed #000; margin-bottom: 1.5mm; }
    .tag .hole span { width: 3.2mm; height: 3.2mm; border-radius: 50%; border: 0.3mm solid #000; }
    .tag .logo { max-width: 70%; max-height: 9mm; object-fit: contain; filter: grayscale(1) contrast(1.3); margin-bottom: 1mm; }
    .tag .st { margin-bottom: .8mm; }
    .tag .pr { margin: 1mm 0 .5mm; }
    .tag .bc { width: 92%; }
    .tag .sz { font-weight: 800; line-height: 1; min-width: 60%; padding: 1mm 1.5mm; border: 0.5mm solid #000; border-radius: 1mm; }
    .gd { padding: ${Math.min(4, t.h * 0.06)}mm ${Math.min(5, t.w * 0.04)}mm; }
    .gd .nm { -webkit-line-clamp: 2; }
    .gp { display: flex; align-items: flex-start; justify-content: center; font-weight: 900; line-height: .9; white-space: nowrap; letter-spacing: -.02em; }
    .gp .rs { margin-top: .35em; margin-right: .15em; font-weight: 800; } .gp .ct { margin-top: .12em; }
    .gb { display: flex; align-items: flex-end; justify-content: space-between; gap: 2mm; margin-top: .8mm; }
    @media screen { body { background: ${preview ? '#e5e7eb' : '#fff'}; padding: ${preview ? '10px' : '0'}; } .pg { background: #fff; margin: 0 auto ${preview ? '10px' : '0'}; box-shadow: ${preview ? '0 1px 4px rgba(0,0,0,.2)' : 'none'}; } }
  </style></head><body>${pages.map(pageHtml).join('')}</body></html>`
}

/** Modelo personalizado salvo neste aparelho. */
export const CUSTOM_STORE = 'zh.labels.custom'
export const LAST_STORE = 'zh.labels.last'
