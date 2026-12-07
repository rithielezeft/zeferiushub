// Ramos de atividade: cada ramo adapta nomes, campos do cliente e da OS.
// Os dados extras ficam em jsonb (client_assets.data e service_orders.custom),
// então um ramo novo é só uma entrada nova aqui, sem mudar o banco.

export type FieldType = 'text' | 'number' | 'select' | 'textarea' | 'date'
export interface FieldDef {
  key: string
  label: string
  type?: FieldType
  options?: string[]
  placeholder?: string
  required?: boolean
  upper?: boolean
  wide?: boolean
}

export interface AssetDef {
  kind: 'vehicle' | 'equipment' | 'property' | 'installation'
  label: string
  plural: string
  fields: FieldDef[]
  /** Monta o título exibido nas listas (ex.: "ABC-1D23 · Gol 2015 prata"). */
  title: (d: Record<string, string>) => string
}

export interface Segment {
  id: SegmentId
  label: string
  description: string
  orderLabel: string
  orderPlural: string
  orderTypes: string[]
  asset: AssetDef | null
  orderFields: FieldDef[]
  /** Comércio: o Estoque vira o centro do sistema (menu, Central e campos de produto). */
  retail?: boolean
  /** Delivery: pedidos por canal (iFood, WhatsApp…), insumos, ficha técnica e compras do mercado. */
  delivery?: boolean
  /** Campos extras do produto neste ramo (tamanho, cor, faixa etária…). */
  productFields?: FieldDef[]
  /** Categorias sugeridas para os produtos. */
  productCategories?: string[]
  /** Todos os tipos de bem da empresa (ramo principal + ramos adicionais liberados pelo admin). */
  assets?: AssetDef[]
  /** Ramos adicionais ativos nesta empresa. */
  extras?: SegmentId[]
  /** Exemplos usados nos campos (título da OS, materiais, orçamento…), de acordo com o ramo. */
  examples?: Examples
  /** Páginas (módulos) que o ramo usa. Sem a lista, o ramo usa todas. */
  modules?: ModuleKey[]
}

export type ModuleKey = 'clients' | 'quotes' | 'orders' | 'contracts' | 'agenda' | 'finance' | 'stock' | 'sales' | 'chat'
export const ALL_MODULES: ModuleKey[] = ['clients', 'orders', 'quotes', 'contracts', 'agenda', 'finance', 'stock', 'sales', 'chat']
const RETAIL_MODULES: ModuleKey[] = ['clients', 'sales', 'stock', 'finance', 'chat']
// serviço em campo (vai até o cliente): sem frente de caixa por padrão
const FIELD_MODULES: ModuleKey[] = ['clients', 'orders', 'quotes', 'agenda', 'contracts', 'stock', 'finance', 'chat']
// provedor: contratos/planos, instalação e suporte; sem orçamento nem caixa
const ISP_MODULES: ModuleKey[] = ['clients', 'orders', 'agenda', 'contracts', 'stock', 'finance', 'chat']
// assistência técnica: bancada + balcão (acessórios); sem agenda nem contratos
// delivery: pedidos, cardápio e insumos; sem cadastro de clientes
const DELIVERY_MODULES: ModuleKey[] = ['sales', 'stock', 'finance', 'chat']
const BENCH_MODULES: ModuleKey[] = ['clients', 'orders', 'quotes', 'stock', 'sales', 'finance', 'chat']

export interface Examples {
  service: string
  material: string
  materials: string
  quote: string
  contract: string
  product: string
  closing: string
  company: string
}

export type SegmentId = 'geral' | 'oficina' | 'eletrica' | 'hidraulica' | 'refrigeracao' | 'internet' | 'assistencia' | 'salao' | 'construcao'
  | 'loja_roupas' | 'loja_brinquedos' | 'loja_utilidades' | 'varejo' | 'delivery'

const join = (...p: (string | undefined)[]) => p.filter((x) => x && x.trim()).join(' ')

export const SEGMENTS: Record<SegmentId, Segment> = {
  geral: {
    id: 'geral',
    examples: { service: 'Manutenção preventiva do equipamento', material: 'Peça de reposição', materials: '2 peças de reposição, 1 kit de fixação…', quote: 'Serviço de manutenção', contract: 'Manutenção mensal', product: 'Kit de manutenção', closing: 'Serviço realizado, garantia, recomendações…', company: 'Silva Serviços' },
    label: 'Serviços em geral',
    description: 'Prestadores de serviço de qualquer área',
    orderLabel: 'Ordem de serviço',
    orderPlural: 'Ordens de serviço',
    orderTypes: ['Instalação', 'Manutenção', 'Visita técnica', 'Orçamento no local', 'Garantia'],
    asset: null,
    orderFields: [],
  },
  oficina: {
    id: 'oficina',
    examples: { service: 'Troca de pastilhas e disco de freio', material: 'Pastilha de freio dianteira', materials: '4 L de óleo 5W30, filtro de óleo, filtro de ar…', quote: 'Revisão completa dos 40.000 km', contract: 'Revisão programada da frota', product: 'Óleo 5W30 sintético 1 L', closing: 'Serviço executado, km da próxima troca, garantia…', company: 'Auto Center Silva' },
    label: 'Oficina mecânica / auto center',
    description: 'Veículos do cliente, KM, combustível e reclamação',
    orderLabel: 'Ordem de serviço',
    orderPlural: 'Ordens de serviço',
    orderTypes: ['Revisão', 'Mecânica', 'Elétrica automotiva', 'Suspensão e freios', 'Funilaria e pintura', 'Troca de óleo', 'Diagnóstico'],
    asset: {
      kind: 'vehicle',
      label: 'Veículo',
      plural: 'Veículos',
      fields: [
        { key: 'plate', label: 'Placa', required: true, upper: true, placeholder: 'ABC1D23' },
        { key: 'brand', label: 'Marca', placeholder: 'Volkswagen' },
        { key: 'model', label: 'Modelo', placeholder: 'Gol 1.0' },
        { key: 'year', label: 'Ano', type: 'number', placeholder: '2018' },
        { key: 'color', label: 'Cor' },
        { key: 'fuel', label: 'Combustível', type: 'select', options: ['Flex', 'Gasolina', 'Etanol', 'Diesel', 'GNV', 'Elétrico', 'Híbrido'] },
        { key: 'km', label: 'KM atual', type: 'number' },
        { key: 'chassis', label: 'Chassi', upper: true },
        { key: 'renavam', label: 'Renavam' },
      ],
      title: (d) => join(d.plate?.toUpperCase(), d.model ? `· ${join(d.brand, d.model, d.year)}` : '', d.color),
    },
    orderFields: [
      { key: 'km_in', label: 'KM de entrada', type: 'number' },
      { key: 'fuel_level', label: 'Nível de combustível', type: 'select', options: ['Reserva', '1/4', '1/2', '3/4', 'Cheio'] },
      { key: 'complaint', label: 'Reclamação do cliente', type: 'textarea', wide: true },
      { key: 'checklist', label: 'Avarias / itens no veículo', type: 'textarea', wide: true, placeholder: 'Riscos, amassados, objetos deixados…' },
    ],
  },
  eletrica: {
    id: 'eletrica',
    modules: FIELD_MODULES,
    examples: { service: 'Troca do quadro de disjuntores', material: 'Disjuntor 20A', materials: '3 disjuntores 20A, 10 m de cabo 2,5 mm…', quote: 'Instalação elétrica do escritório', contract: 'Manutenção elétrica mensal', product: 'Disjuntor bipolar 40A', closing: 'Serviço realizado, garantia, recomendações…', company: 'Elétrica Silva' },
    label: 'Elétrica',
    description: 'Imóvel do cliente, padrão de entrada, tensão e carga',
    orderLabel: 'Ordem de serviço',
    orderPlural: 'Ordens de serviço',
    orderTypes: ['Instalação', 'Manutenção', 'Emergência', 'Quadro de distribuição', 'Padrão de entrada', 'Laudo / vistoria', 'SPDA / aterramento'],
    asset: {
      kind: 'property',
      label: 'Imóvel',
      plural: 'Imóveis',
      fields: [
        { key: 'name', label: 'Identificação', required: true, placeholder: 'Casa principal, Loja centro…' },
        { key: 'type', label: 'Tipo', type: 'select', options: ['Casa', 'Apartamento', 'Comércio', 'Indústria', 'Condomínio', 'Rural'] },
        { key: 'phase', label: 'Padrão de entrada', type: 'select', options: ['Monofásico', 'Bifásico', 'Trifásico'] },
        { key: 'voltage', label: 'Tensão', type: 'select', options: ['127 V', '220 V', '127/220 V', '220/380 V'] },
        { key: 'main_breaker', label: 'Disjuntor geral (A)', type: 'number' },
        { key: 'meter', label: 'Nº do medidor / UC' },
        { key: 'notes', label: 'Observações da instalação', type: 'textarea', wide: true },
      ],
      title: (d) => join(d.name, d.type ? `· ${d.type}` : '', d.phase ? `· ${d.phase}` : ''),
    },
    orderFields: [
      { key: 'load_kw', label: 'Carga / potência (kW)', type: 'number' },
      { key: 'risk', label: 'Risco', type: 'select', options: ['Baixo', 'Médio', 'Alto — exige desligamento'] },
      { key: 'art', label: 'ART / responsável técnico' },
      { key: 'measurements', label: 'Medições (tensão, isolamento, aterramento)', type: 'textarea', wide: true },
    ],
  },
  hidraulica: {
    id: 'hidraulica',
    modules: FIELD_MODULES,
    examples: { service: 'Conserto de vazamento na cozinha', material: 'Registro de gaveta 3/4', materials: '1 registro 3/4, 2 m de tubo PVC 25 mm, fita veda-rosca…', quote: 'Troca da tubulação do banheiro', contract: 'Manutenção hidráulica mensal', product: 'Tubo PVC soldável 25 mm', closing: 'Vazamento sanado, teste de pressão, garantia…', company: 'Hidráulica Silva' },
    label: 'Hidráulica / encanador',
    description: 'Imóvel, tubulação, local e tipo do problema',
    orderLabel: 'Ordem de serviço',
    orderPlural: 'Ordens de serviço',
    orderTypes: ['Vazamento', 'Desentupimento', 'Instalação', 'Caixa d’água', 'Aquecedor', 'Caça-vazamento', 'Esgoto'],
    asset: {
      kind: 'property',
      label: 'Imóvel',
      plural: 'Imóveis',
      fields: [
        { key: 'name', label: 'Identificação', required: true, placeholder: 'Casa, Apto 32…' },
        { key: 'type', label: 'Tipo', type: 'select', options: ['Casa', 'Apartamento', 'Comércio', 'Condomínio'] },
        { key: 'pipe', label: 'Tubulação', type: 'select', options: ['PVC', 'PPR', 'Cobre', 'Galvanizado', 'PEX', 'Misto'] },
        { key: 'tank', label: 'Caixa d’água (litros)', type: 'number' },
        { key: 'heater', label: 'Aquecedor', type: 'select', options: ['Não tem', 'Gás', 'Elétrico', 'Solar'] },
      ],
      title: (d) => join(d.name, d.type ? `· ${d.type}` : ''),
    },
    orderFields: [
      { key: 'place', label: 'Local', type: 'select', options: ['Cozinha', 'Banheiro', 'Área de serviço', 'Área externa', 'Telhado / caixa', 'Garagem'] },
      { key: 'urgency', label: 'Urgência', type: 'select', options: ['Normal', 'Urgente', 'Emergência (água parada / alagando)'] },
      { key: 'diagnosis', label: 'Diagnóstico', type: 'textarea', wide: true },
    ],
  },
  refrigeracao: {
    id: 'refrigeracao',
    modules: FIELD_MODULES,
    examples: { service: 'Limpeza e higienização do split 12.000 BTUs', material: 'Gás R410A (kg)', materials: '1 kg de gás R410A, 2 m de tubo de cobre, isolamento…', quote: 'Instalação de 2 splits 9.000 BTUs', contract: 'Contrato de PMOC mensal', product: 'Capacitor 35 µF', closing: 'Equipamento higienizado, pressão do gás, garantia…', company: 'Clima Silva Refrigeração' },
    label: 'Ar-condicionado / refrigeração',
    description: 'Equipamentos do cliente com BTUs, gás e nº de série',
    orderLabel: 'Ordem de serviço',
    orderPlural: 'Ordens de serviço',
    orderTypes: ['Instalação', 'Limpeza / higienização', 'Preventiva', 'Corretiva', 'Carga de gás', 'Desinstalação', 'PMOC'],
    asset: {
      kind: 'equipment',
      label: 'Equipamento',
      plural: 'Equipamentos',
      fields: [
        { key: 'type', label: 'Tipo', type: 'select', required: true, options: ['Split hi-wall', 'Split inverter', 'Janela', 'Cassete', 'Piso-teto', 'Multi-split', 'Geladeira / freezer', 'Câmara fria'] },
        { key: 'brand', label: 'Marca' },
        { key: 'model', label: 'Modelo' },
        { key: 'btus', label: 'BTUs', type: 'select', options: ['7.000', '9.000', '12.000', '18.000', '22.000', '24.000', '30.000', '36.000', '48.000', '60.000'] },
        { key: 'gas', label: 'Gás', type: 'select', options: ['R-410A', 'R-32', 'R-22', 'R-134a', 'R-404A'] },
        { key: 'serial', label: 'Nº de série', upper: true },
        { key: 'room', label: 'Ambiente', placeholder: 'Sala, quarto 1…' },
        { key: 'installed_at', label: 'Instalado em', type: 'date' },
      ],
      title: (d) => join(d.type, d.btus ? `${d.btus} BTUs` : '', d.brand, d.room ? `· ${d.room}` : ''),
    },
    orderFields: [
      { key: 'pressure', label: 'Pressão (psi)', type: 'number' },
      { key: 'temp_out', label: 'Temperatura na saída (°C)', type: 'number' },
      { key: 'next_maintenance', label: 'Próxima manutenção', type: 'date' },
    ],
  },
  internet: {
    id: 'internet',
    modules: ISP_MODULES,
    examples: { service: 'Instalação de fibra óptica', material: 'Roteador Wi-Fi', materials: '1 ONU, 1 roteador, 30 m de cabo drop…', quote: 'Instalação de internet fibra 500 Mega', contract: 'Plano de internet 300 Mega', product: 'Roteador dual band', closing: 'Sinal medido, equipamento instalado, senha do Wi-Fi…', company: 'Silva Net' },
    label: 'Provedor de internet',
    description: 'Instalações com plano, PPPoE, ONU e CTO',
    orderLabel: 'Ordem de serviço',
    orderPlural: 'Ordens de serviço',
    orderTypes: ['Instalação fibra', 'Mudança de endereço', 'Troca de equipamento', 'Suporte técnico', 'Retirada de equipamento', 'Serviço'],
    asset: {
      kind: 'installation',
      label: 'Instalação',
      plural: 'Instalações',
      fields: [
        { key: 'plan', label: 'Plano', required: true, placeholder: '500 Mega' },
        { key: 'pppoe', label: 'Login PPPoE' },
        { key: 'onu_serial', label: 'Serial da ONU', upper: true },
        { key: 'mac', label: 'MAC', upper: true },
        { key: 'ip', label: 'IP' },
        { key: 'cto', label: 'CTO / porta', placeholder: 'CTO-12 / P4' },
        { key: 'router', label: 'Roteador' },
      ],
      title: (d) => join(d.plan, d.pppoe ? `· ${d.pppoe}` : '', d.cto ? `· ${d.cto}` : ''),
    },
    orderFields: [
      { key: 'signal_dbm', label: 'Sinal (dBm)', type: 'number', placeholder: '-19.5' },
      { key: 'cable_m', label: 'Cabo drop usado (m)', type: 'number' },
      { key: 'equipment_out', label: 'Equipamento retirado', placeholder: 'Serial / modelo' },
    ],
  },
  assistencia: {
    id: 'assistencia',
    modules: BENCH_MODULES,
    examples: { service: 'Troca de tela do celular', material: 'Tela frontal (display)', materials: '1 tela, 1 película, adesivo de vedação…', quote: 'Reparo de placa do notebook', contract: 'Manutenção de equipamentos da empresa', product: 'Bateria para celular', closing: 'Defeito, peça trocada, garantia de 90 dias…', company: 'Silva Assistência Técnica' },
    label: 'Assistência técnica (eletrônicos)',
    description: 'Aparelhos com IMEI/série, defeito e acessórios',
    orderLabel: 'Ordem de serviço',
    orderPlural: 'Ordens de serviço',
    orderTypes: ['Orçamento', 'Reparo', 'Troca de tela', 'Bateria', 'Placa', 'Software', 'Garantia'],
    asset: {
      kind: 'equipment',
      label: 'Aparelho',
      plural: 'Aparelhos',
      fields: [
        { key: 'device', label: 'Aparelho', type: 'select', required: true, options: ['Celular', 'Notebook', 'Computador', 'Tablet', 'TV', 'Videogame', 'Impressora', 'Outro'] },
        { key: 'brand', label: 'Marca' },
        { key: 'model', label: 'Modelo' },
        { key: 'serial', label: 'Nº de série / IMEI', upper: true },
        { key: 'color', label: 'Cor' },
      ],
      title: (d) => join(d.device, d.brand, d.model, d.serial ? `· ${d.serial}` : ''),
    },
    orderFields: [
      { key: 'defect', label: 'Defeito relatado', type: 'textarea', wide: true },
      { key: 'condition', label: 'Estado do aparelho', type: 'textarea', wide: true, placeholder: 'Riscos, trincas, sinais de umidade…' },
      { key: 'accessories', label: 'Acessórios deixados', placeholder: 'Carregador, capa, chip…' },
      { key: 'warranty_days', label: 'Garantia (dias)', type: 'number' },
    ],
  },
  salao: {
    id: 'salao',
    examples: { service: 'Corte e escova', material: 'Coloração (tubo)', materials: '1 tubo de coloração, 1 oxidante, máscara…', quote: 'Pacote noiva', contract: 'Plano mensal de escova', product: 'Shampoo profissional 1 L', closing: 'Procedimento realizado, cuidados em casa…', company: 'Studio Silva' },
    modules: ['clients', 'orders', 'agenda', 'sales', 'stock', 'finance', 'chat'],
    label: 'Salão de beleza / estética',
    description: 'Atendimentos com serviço e profissional',
    orderLabel: 'Atendimento',
    orderPlural: 'Atendimentos',
    orderTypes: ['Corte', 'Coloração', 'Escova', 'Manicure / pedicure', 'Sobrancelha', 'Depilação', 'Estética facial', 'Massagem'],
    asset: null,
    orderFields: [
      { key: 'products', label: 'Produtos usados', type: 'textarea', wide: true },
      { key: 'preferences', label: 'Preferências / alergias', type: 'textarea', wide: true },
    ],
  },
  construcao: {
    id: 'construcao',
    modules: FIELD_MODULES,
    examples: { service: 'Reboco da parede da sala', material: 'Saco de cimento 50 kg', materials: '10 sacos de cimento, 2 m³ de areia, 500 tijolos…', quote: 'Reforma completa do banheiro', contract: 'Obra por etapas', product: 'Argamassa AC-II 20 kg', closing: 'Etapa concluída, materiais usados, próxima etapa…', company: 'Construtora Silva' },
    label: 'Construção / reformas',
    description: 'Obras do cliente com área, etapa e responsável',
    orderLabel: 'Ordem de serviço',
    orderPlural: 'Ordens de serviço',
    orderTypes: ['Fundação', 'Alvenaria', 'Elétrica', 'Hidráulica', 'Telhado', 'Acabamento', 'Pintura', 'Vistoria'],
    asset: {
      kind: 'property',
      label: 'Obra',
      plural: 'Obras',
      fields: [
        { key: 'name', label: 'Nome da obra', required: true },
        { key: 'type', label: 'Tipo', type: 'select', options: ['Construção nova', 'Reforma', 'Ampliação', 'Manutenção predial'] },
        { key: 'area_m2', label: 'Área (m²)', type: 'number' },
        { key: 'start', label: 'Início previsto', type: 'date' },
        { key: 'end', label: 'Entrega prevista', type: 'date' },
        { key: 'engineer', label: 'Responsável técnico' },
      ],
      title: (d) => join(d.name, d.type ? `· ${d.type}` : '', d.area_m2 ? `· ${d.area_m2} m²` : ''),
    },
    orderFields: [
      { key: 'workers', label: 'Equipe no local (pessoas)', type: 'number' },
      { key: 'progress', label: 'Andamento (%)', type: 'number' },
      { key: 'materials_needed', label: 'Materiais a comprar', type: 'textarea', wide: true },
    ],
  },
  loja_roupas: {
    id: 'loja_roupas',
    examples: { service: 'Ajuste de barra da calça', material: 'Linha de costura', materials: '1 zíper, linha, botões…', quote: 'Uniformes da empresa', contract: 'Fornecimento mensal de uniformes', product: 'Camiseta básica algodão', closing: 'Peça ajustada, retirada, troca em 7 dias…', company: 'Moda Silva' },
    label: 'Loja de roupas e calçados',
    description: 'Estoque por tamanho e cor, código de barras e fotos',
    orderLabel: 'Pedido',
    orderPlural: 'Pedidos',
    orderTypes: ['Venda no balcão', 'Entrega', 'Encomenda', 'Troca', 'Ajuste / costura'],
    asset: null,
    orderFields: [{ key: 'delivery', label: 'Entrega / retirada', type: 'select', options: ['Retirada na loja', 'Entrega', 'Correios'] }],
    retail: true,
    modules: RETAIL_MODULES,
    productCategories: ['Camisetas', 'Calças', 'Vestidos', 'Blusas', 'Shorts e saias', 'Moda íntima', 'Calçados', 'Acessórios', 'Infantil'],
    productFields: [
      { key: 'tamanho', label: 'Tamanho', type: 'select', options: ['PP', 'P', 'M', 'G', 'GG', 'XG', 'Único', '34', '36', '38', '40', '42', '44', '46', '48', '2', '4', '6', '8', '10', '12', '14', '16'] },
      { key: 'cor', label: 'Cor' },
      { key: 'genero', label: 'Gênero', type: 'select', options: ['Feminino', 'Masculino', 'Infantil', 'Unissex'] },
      { key: 'colecao', label: 'Coleção' },
      { key: 'tecido', label: 'Tecido / material' },
    ],
  },
  loja_brinquedos: {
    id: 'loja_brinquedos',
    examples: { service: 'Montagem de brinquedo', material: 'Pilhas AA (par)', materials: '4 pilhas AA, embalagem para presente…', quote: 'Kit de brinquedos para evento', contract: 'Fornecimento mensal para escola', product: 'Boneca de pano', closing: 'Montado e testado, garantia do fabricante…', company: 'Brinquedos Silva' },
    label: 'Loja de brinquedos',
    description: 'Faixa etária, certificação Inmetro, pilhas e fotos',
    orderLabel: 'Pedido',
    orderPlural: 'Pedidos',
    orderTypes: ['Venda no balcão', 'Entrega', 'Encomenda', 'Troca', 'Presente'],
    asset: null,
    orderFields: [{ key: 'gift_wrap', label: 'Embrulho para presente', type: 'select', options: ['Não', 'Sim'] }],
    retail: true,
    modules: RETAIL_MODULES,
    productCategories: ['Bonecas', 'Carrinhos', 'Jogos de tabuleiro', 'Pelúcias', 'Educativos', 'Bebês', 'Montar / blocos', 'Ao ar livre', 'Eletrônicos'],
    productFields: [
      { key: 'faixa_etaria', label: 'Faixa etária', type: 'select', options: ['0 a 2 anos', '3 a 5 anos', '6 a 8 anos', '9 a 12 anos', '12+ anos', 'Adulto'] },
      { key: 'inmetro', label: 'Certificado Inmetro', type: 'select', options: ['Sim', 'Não'] },
      { key: 'pilhas', label: 'Usa pilhas', type: 'select', options: ['Não', 'Sim, inclusas', 'Sim, não inclusas'] },
      { key: 'material', label: 'Material' },
    ],
  },
  loja_utilidades: {
    id: 'loja_utilidades',
    examples: { service: 'Entrega e montagem', material: 'Parafusos e buchas', materials: 'Kit de parafusos, buchas…', quote: 'Kit cozinha completo', contract: 'Fornecimento mensal', product: 'Jogo de panelas antiaderente', closing: 'Entregue e montado, garantia…', company: 'Utilidades Silva' },
    label: 'Utilidades e utensílios',
    description: 'Casa, cozinha e presentes, com voltagem e medidas',
    orderLabel: 'Pedido',
    orderPlural: 'Pedidos',
    orderTypes: ['Venda no balcão', 'Entrega', 'Encomenda', 'Troca'],
    asset: null,
    orderFields: [],
    retail: true,
    modules: RETAIL_MODULES,
    productCategories: ['Cozinha', 'Mesa posta', 'Organização', 'Limpeza', 'Banheiro', 'Decoração', 'Eletroportáteis', 'Ferramentas', 'Presentes'],
    productFields: [
      { key: 'material', label: 'Material' },
      { key: 'voltagem', label: 'Voltagem', type: 'select', options: ['Não se aplica', '127V', '220V', 'Bivolt'] },
      { key: 'medidas', label: 'Medidas / capacidade' },
      { key: 'cor', label: 'Cor' },
    ],
  },
  varejo: {
    id: 'varejo',
    examples: { service: 'Entrega ao cliente', material: 'Embalagem', materials: 'Caixas, sacolas…', quote: 'Pedido para empresa', contract: 'Fornecimento mensal', product: 'Produto de exemplo', closing: 'Entregue, troca em 7 dias…', company: 'Comercial Silva' },
    label: 'Outro comércio / varejo',
    description: 'Qualquer loja com produtos, estoque e código de barras',
    orderLabel: 'Pedido',
    orderPlural: 'Pedidos',
    orderTypes: ['Venda no balcão', 'Entrega', 'Encomenda', 'Troca'],
    asset: null,
    orderFields: [],
    retail: true,
    modules: RETAIL_MODULES,
    productCategories: [],
    productFields: [],
  },
  delivery: {
    id: 'delivery',
    examples: { service: 'Entrega do pedido', material: 'Embalagem para viagem', materials: 'Embalagens, sachês, guardanapos…', quote: 'Pedido para evento', contract: 'Marmitas semanais', product: 'X-burguer artesanal', closing: 'Pedido entregue', company: 'Sabor da Casa Delivery' },
    label: 'Delivery e alimentação',
    description: 'Pedidos do iFood e WhatsApp, cardápio, ficha técnica e compras do mercado',
    orderLabel: 'Pedido',
    orderPlural: 'Pedidos',
    orderTypes: ['Entrega', 'Retirada no balcão', 'Consumo no local'],
    asset: null,
    orderFields: [],
    retail: true,
    delivery: true,
    modules: DELIVERY_MODULES,
    productCategories: ['Lanches', 'Pizzas', 'Porções', 'Pratos', 'Marmitas', 'Combos', 'Açaí', 'Sobremesas', 'Bebidas', 'Adicionais'],
    productFields: [
      { key: 'serve', label: 'Serve quantas pessoas', type: 'number' },
      { key: 'preparo', label: 'Tempo de preparo (min)', type: 'number' },
      { key: 'ingredientes', label: 'Descrição no cardápio', type: 'textarea', wide: true, placeholder: 'Pão brioche, blend 180 g, cheddar, bacon…' },
    ],
  },
}

export const SEGMENT_LIST = Object.values(SEGMENTS)
export const segmentOf = (id: string | null | undefined): Segment => SEGMENTS[(id as SegmentId) ?? 'geral'] ?? SEGMENTS.geral

const uniqBy = <T,>(list: T[], key: (x: T) => string) => { const seen = new Set<string>(); return list.filter((x) => { const k = key(x); if (seen.has(k)) return false; seen.add(k); return true }) }

/** O que cada ramo acrescenta quando é adicionado a uma empresa de outro ramo (texto para o admin). */
export function segmentAdds(s: Segment): string[] {
  const out: string[] = []
  if (s.asset) out.push(`${s.asset.plural} do cliente (${s.asset.fields.slice(0, 3).map((f) => f.label.toLowerCase()).join(', ')}…)`)
  if (s.orderFields.length) out.push(`campos na OS: ${s.orderFields.slice(0, 3).map((f) => f.label.toLowerCase()).join(', ')}${s.orderFields.length > 3 ? '…' : ''}`)
  if (s.orderTypes.length) out.push(`tipos de OS: ${s.orderTypes.slice(0, 3).join(', ')}${s.orderTypes.length > 3 ? '…' : ''}`)
  if (s.productFields?.length) out.push(`campos do produto: ${s.productFields.map((f) => f.label.toLowerCase()).join(', ')}`)
  if (s.retail) out.push('estoque e frente de caixa em destaque')
  if (s.delivery) out.push('pedidos de delivery por canal, insumos, ficha técnica e compras do mercado')
  return out
}

/**
 * Ramo da empresa com os ramos adicionais liberados pelo admin da plataforma:
 * nomes e menu seguem o ramo principal; campos, tipos de OS, bens e campos de produto somam os dos adicionais.
 */
export function composeSegment(primaryId: string | null | undefined, extraIds: string[] | null | undefined): Segment {
  const base = segmentOf(primaryId)
  const extras = (extraIds ?? []).map((id) => SEGMENTS[id as SegmentId]).filter((x): x is Segment => !!x && x.id !== base.id)
  const all = [base, ...extras]
  const assets = uniqBy(all.map((x) => x.asset).filter((a): a is AssetDef => !!a), (a) => a.kind)
  if (!extras.length) return { ...base, assets, extras: [] }
  const productFields = uniqBy(all.flatMap((x) => x.productFields ?? []), (f) => f.key)
  return {
    ...base,
    asset: base.asset ?? assets[0] ?? null,
    assets,
    orderTypes: [...new Set(all.flatMap((x) => x.orderTypes))],
    orderFields: uniqBy(all.flatMap((x) => x.orderFields), (f) => f.key),
    productFields: productFields.length ? productFields : undefined,
    productCategories: [...new Set(all.flatMap((x) => x.productCategories ?? []))],
    retail: base.retail,
    delivery: all.some((x) => x.delivery),
    extras: extras.map((x) => x.id),
    modules: [...new Set(all.flatMap((x) => x.modules ?? ALL_MODULES))],
  }
}

/** Páginas que o ramo (com os ramos adicionais) usa por padrão. */
export const segmentModules = (s: Pick<Segment, 'modules'>): ModuleKey[] => s.modules ?? ALL_MODULES

/** Exemplos de preenchimento do ramo (cai no ramo geral se faltar). */
export function examplesOf(seg: Pick<Segment, 'id' | 'examples'> | null | undefined): Examples {
  return seg?.examples ?? SEGMENTS.geral.examples!
}
