export const REFERENCE_IMAGE_DISCLAIMER = 'Illustrative Reference Image – This is not an actual photograph of the reported location.'

export const FALLBACK_REFERENCE_IMAGE = Object.freeze({
  id: 'other-infrastructure',
  category: 'Other electricity infrastructure issues',
  title: 'General Electricity Infrastructure',
  description: 'Illustrative diagram showing general public electricity poles, overhead lines, and distribution equipment.',
  src: '/complaint-references/other-infrastructure.svg',
  fallbackSrc: '/complaint-references/other-infrastructure.svg',
  alt: 'Illustrative reference diagram of electricity distribution infrastructure',
  disclaimer: REFERENCE_IMAGE_DISCLAIMER,
})

export const COMPLAINT_REFERENCE_IMAGES = Object.freeze({
  'Damaged electric pole': Object.freeze({
    id: 'damaged-pole',
    category: 'Damaged electric pole',
    title: 'Damaged Electric Pole',
    description: 'Illustrative diagram showing a leaning or structurally cracked utility pole.',
    src: '/complaint-references/damaged-pole.svg',
    fallbackSrc: '/complaint-references/other-infrastructure.svg',
    alt: 'Illustrative reference diagram of a damaged electricity pole',
    disclaimer: REFERENCE_IMAGE_DISCLAIMER,
  }),
  'Fallen electric pole': Object.freeze({
    id: 'fallen-pole',
    category: 'Fallen electric pole',
    title: 'Fallen Electric Pole',
    description: 'Illustrative diagram showing a collapsed pole and downed overhead conductors.',
    src: '/complaint-references/fallen-pole.svg',
    fallbackSrc: '/complaint-references/other-infrastructure.svg',
    alt: 'Illustrative reference diagram of a fallen electricity pole',
    disclaimer: REFERENCE_IMAGE_DISCLAIMER,
  }),
  'Transformer problem': Object.freeze({
    id: 'transformer-problem',
    category: 'Transformer problem',
    title: 'Electrical Transformer Issue',
    description: 'Illustrative diagram showing a distribution transformer unit and high-voltage bushings.',
    src: '/complaint-references/transformer-problem.svg',
    fallbackSrc: '/complaint-references/other-infrastructure.svg',
    alt: 'Illustrative reference diagram of an electrical transformer unit',
    disclaimer: REFERENCE_IMAGE_DISCLAIMER,
  }),
  'Exposed electrical wires': Object.freeze({
    id: 'exposed-wires',
    category: 'Exposed electrical wires',
    title: 'Exposed Electrical Wires',
    description: 'Illustrative diagram showing snapped or low-hanging live overhead electrical conductors.',
    src: '/complaint-references/exposed-wires.svg',
    fallbackSrc: '/complaint-references/other-infrastructure.svg',
    alt: 'Illustrative reference diagram of exposed electrical wires',
    disclaimer: REFERENCE_IMAGE_DISCLAIMER,
  }),
  'Damaged distribution box': Object.freeze({
    id: 'distribution-box',
    category: 'Damaged distribution box',
    title: 'Damaged Distribution Box',
    description: 'Illustrative diagram showing an open or damaged feeder pillar / distribution cabinet.',
    src: '/complaint-references/distribution-box.svg',
    fallbackSrc: '/complaint-references/other-infrastructure.svg',
    alt: 'Illustrative reference diagram of a damaged electrical distribution box',
    disclaimer: REFERENCE_IMAGE_DISCLAIMER,
  }),
  'Underground cable problem': Object.freeze({
    id: 'underground-cable',
    category: 'Underground cable problem',
    title: 'Underground Electrical Cable',
    description: 'Illustrative diagram showing exposed armored underground cable conduit in a service trench.',
    src: '/complaint-references/underground-cable.svg',
    fallbackSrc: '/complaint-references/other-infrastructure.svg',
    alt: 'Illustrative reference diagram of an underground electrical cable issue',
    disclaimer: REFERENCE_IMAGE_DISCLAIMER,
  }),
  'Other electricity infrastructure issues': FALLBACK_REFERENCE_IMAGE,
})

const BY_REFERENCE_ID = new Map(
  Object.values(COMPLAINT_REFERENCE_IMAGES).map((entry) => [entry.id, entry]),
)

export function getReferenceImageIdForCategory(category) {
  const clean = String(category || '').trim()
  return COMPLAINT_REFERENCE_IMAGES[clean]?.id || FALLBACK_REFERENCE_IMAGE.id
}

export function getComplaintReferenceImage(categoryOrId) {
  const clean = String(categoryOrId || '').trim()
  if (clean && COMPLAINT_REFERENCE_IMAGES[clean]) {
    return COMPLAINT_REFERENCE_IMAGES[clean]
  }
  if (clean && BY_REFERENCE_ID.has(clean)) {
    return BY_REFERENCE_ID.get(clean)
  }
  return FALLBACK_REFERENCE_IMAGE
}
