// @vitest-environment happy-dom
import { describe, it, expect, vi } from 'vitest'
import { mount } from '@vue/test-utils'

const useHead = vi.fn()
vi.stubGlobal('useHead', useHead)
vi.stubGlobal('useSeoMeta', vi.fn())

import ImpressumPage from './impressum.vue'
import PrivacyPage from './privacy.vue'
import TermsPage from './terms.vue'

const stubs = {
  NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
  PageHero: { template: '<div><slot /></div>' },
}
const mountPage = (page: object) => mount(page, { global: { stubs } })
const hrefs = (w: ReturnType<typeof mountPage>) => w.findAll('a').map(a => a.attributes('href'))
const emailsOutsideEmailOff = (html: string) =>
  html.replace(/<!--email_off-->[\s\S]*?<!--email_on-->/g, '').match(/webmaster@trailradar\.org/g) ?? []

describe('/impressum', () => {
  it('names the provider with address and contact, under § 5 DDG', () => {
    const text = mountPage(ImpressumPage).text()
    expect(text).toContain('§ 5 DDG')
    expect(text).toContain('Fabian Eichfeldt')
    expect(text).toContain('95447 Bayreuth')
    expect(text).toContain('webmaster@trailradar.org')
  })

  it('offers the contact form as second contact channel', () => {
    const w = mountPage(ImpressumPage)
    expect(hrefs(w)).toContain('/kontakt')
  })

  it('has a back link to the map and its own canonical url', () => {
    useHead.mockClear()
    const w = mountPage(ImpressumPage)
    expect(w.find('a.back-link').attributes('href')).toBe('/map')
    expect(JSON.stringify(useHead.mock.calls)).toContain('https://trailradar.org/impressum')
  })
})

describe('/privacy', () => {
  it('is the privacy policy only — the imprint lives on /impressum', () => {
    const w = mountPage(PrivacyPage)
    expect(w.get('h1').text()).toBe('Datenschutzerklärung')
    expect(w.findAll('h2').map(h => h.text())).not.toContain('Impressum')
    expect(hrefs(w)).toContain('/impressum')
  })

  it('covers the Supporter subscription: Creem as controller, Resend as processor, the cancel form', () => {
    const text = mountPage(PrivacyPage).text()
    expect(text).toContain('Armitage Labs OÜ')
    expect(text).toContain('Resend')
    expect(text).toContain('Verträge hier kündigen')
  })

  it('names who receives data when the 3D view is opened', () => {
    const text = mountPage(PrivacyPage).text()
    for (const name of ['Mapterhorn', 'OpenStreetMap Foundation', 'Baden-Württemberg', 'Vermessung Bayern', 'GDI-Th']) expect(text).toContain(name)
  })

  it('covers the contact form, which is live already (not part of the pre-launch note)', () => {
    const w = mountPage(PrivacyPage)
    const section = w.findAll('h2').find(h => h.text().includes('Kontaktformular'))
    expect(section).toBeTruthy()
    expect(hrefs(w)).toContain('/kontakt')
    expect(w.text()).toMatch(/Kontaktformular[\s\S]*Resend/)
  })

  it('discloses the self-hosted Umami analytics, the A/B variants and the own visit counter', () => {
    const w = mountPage(PrivacyPage)
    const text = w.text()
    expect(w.findAll('h2').map(h => h.text()).join('|')).toMatch(/Reichweitenmessung/)
    expect(text).toContain('Umami')
    expect(text).toContain('Hetzner Online GmbH')
    expect(text).toMatch(/A\/B-Test/)
    expect(text).toMatch(/alle 30 Sekunden/)
    expect(text).toMatch(/Ladezeiten[\s\S]*nichts gespeichert[\s\S]*Verbindungsart/)
    expect(text).toMatch(/Seitenaufrufe[\s\S]*ohne IP-Adresse/)
    expect(text).toMatch(/Empfänger[\s\S]*Hetzner/)
    // Analytics is live, so the old blanket claim would be false.
    expect(text).not.toMatch(/Wir nutzen kein Tracking/)
  })

  it('lists every data-subject right incl. the complaint to the Bavarian authority', () => {
    const text = mountPage(PrivacyPage).text()
    for (const right of ['Auskunft', 'Berichtigung', 'Löschung', 'Einschränkung', 'Datenübertragbarkeit', 'Widerspruch', 'Beschwerde']) {
      expect(text).toContain(right)
    }
    expect(text).toContain('Bayerisches Landesamt für Datenschutzaufsicht')
  })
})

describe('/terms', () => {
  it('has a Supporter section with Creem as seller and the cancel page', () => {
    const w = mountPage(TermsPage)
    expect(w.text()).toContain('Supporter-Abo')
    expect(w.text()).toContain('Armitage Labs OÜ')
    expect(hrefs(w)).toContain('/kuendigen')
    expect(hrefs(w)).toContain('/impressum')
  })

  it('says that features are tested in variants', () => {
    expect(mountPage(TermsPage).text()).toMatch(/unterschiedlichen Varianten/)
  })

  it('points to the pricing page', () => {
    expect(hrefs(mountPage(TermsPage))).toContain('/plans')
  })

  it('yearly plan continues monthly and is cancellable monthly after the first year (§ 309 Nr. 9 BGB)', () => {
    const text = mountPage(TermsPage).text()
    expect(text).toMatch(/Nach Ablauf des ersten Jahres läuft das Jahres-Abo auf unbestimmte Zeit monatlich weiter/)
  })

  it('promises the 14-day money-back and the e-mail cancel confirmation', () => {
    const text = mountPage(TermsPage).text()
    expect(text).toContain('14 Tage')
    expect(text).toContain('per E-Mail')
  })

  it('does not exclude liability for intent, gross negligence or injury', () => {
    const text = mountPage(TermsPage).text()
    expect(text).toContain('Vorsatz und grobe Fahrlässigkeit')
    expect(text).toContain('Leben, Körper oder Gesundheit')
  })
})

// Creem's account review reads "not yet bookable" as "product not ready for production".
describe('Creem review: subscription reads as a regular offer', () => {
  it.each([['/impressum', ImpressumPage], ['/privacy', PrivacyPage], ['/terms', TermsPage]])(
    '%s has no pre-launch wording', (_path, page) => {
      expect(mountPage(page).text()).not.toMatch(/in Vorbereitung|noch nicht buchbar|ab (seinem|dem) Start/)
    })

  it.each([['/impressum', ImpressumPage], ['/privacy', PrivacyPage], ['/terms', TermsPage]])(
    '%s keeps every support e-mail out of Cloudflare obfuscation', (_path, page) => {
      expect(emailsOutsideEmailOff(mountPage(page).html())).toEqual([])
    })
})
