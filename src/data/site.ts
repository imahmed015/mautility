// Central place for content shared across multiple components/pages.
// Editing here updates the navbar, footer, and any page that reuses these lists.

export const SITE = {
  name: 'MA Utility Solutions',
  url: 'https://mautilitysolutions.co.uk',
  email: 'admin@mautilitysolutions.co.uk',
  complaintsEmail: 'admin@mautilitysolutions.co.uk', // no separate complaints mailbox exists yet — same inbox
  phone: '07414 699195',
  phoneHref: 'tel:+447414699195',
  tagline:
    'Independent UK business brokerage for energy, water, solar and trades, comparing a wide panel of suppliers — for SMEs, sole traders, landlords and multi-site businesses.',
};

// Statutory company details. UK law requires a limited company's website to show its
// registered name, where it's registered, its company number and registered office —
// keep these matching Companies House exactly.
export const COMPANY = {
  legalName: 'MA Utility Solutions Ltd',
  registeredIn: 'England & Wales',
  number: '17283404',
  registeredOffice: '122 Bushbury Road, Birmingham, B33 9NJ',
  companiesHouseUrl: 'https://find-and-update.company-information.service.gov.uk/company/17283404',
  icoNumber: 'ZC203801',
  // The ICO's own public register entry — always current (unlike a downloaded certificate,
  // which goes stale at each annual renewal) and offers the official certificate download.
  icoRegisterUrl: 'https://ico.org.uk/ESDWebPages/Entry/ZC203801',
  // ADR scheme membership (shown by Credentials.astro and AdrBadge.astro).
  adrScheme: 'The Dispute Resolution Ombudsman',
  adrSchemeUrl: 'https://www.disputeresolutionombudsman.org/',
  adrMemberNumber: 'E3593',
};

// Headline figures used on more than one page (homepage hero, About page), so they can't
// drift apart. Keep them true and verifiable — they're trust claims.
export const STATS = {
  accountsManaged: '300+',
  experience: '1+ year',
};

// A primary nav entry is either a plain link, or a parent with a nested list of
// links (rendered as a click-to-open dropdown on desktop / accordion on mobile —
// see Navbar.astro).
export type NavLink = { label: string; href: string };
export type NavParent = { label: string; children: NavLink[] };
export type NavItem = NavLink | NavParent;

export const PRIMARY_NAV: NavItem[] = [
  { label: 'Home', href: '/' },
  { label: 'About', href: '/about/' },
  {
    label: 'Services',
    children: [
      { label: 'Solar', href: '/solar/' },
      { label: 'Utilities', href: '/utilities/' },
      { label: 'Fixtures', href: '/fixtures/' },
      { label: 'Free bill check', href: '/bill-check/' },
    ],
  },
];

export const FOOTER_PAGES = [
  { label: 'Home', href: '/' },
  { label: 'About', href: '/about/' },
  { label: 'Solar', href: '/solar/' },
  { label: 'Utilities', href: '/utilities/' },
  { label: 'Fixtures', href: '/fixtures/' },
  { label: 'Free bill check', href: '/bill-check/' },
  { label: 'Contact', href: '/contact/' },
  { label: 'Feedback', href: '/feedback/' },
];

export const COMPLIANCE_LINKS = [
  { label: 'Complaints Procedure', href: '/complaints/' },
  { label: 'Privacy Policy', href: '/privacy/' },
  { label: 'Terms & Conditions', href: '/terms/' },
];

export const TRADES = [
  'Carpenters',
  'Plumbers',
  'Electricians',
  'Painters',
  'Roofers',
  'Tilers',
  'Plasterers',
  'Groundworkers',
  'General Builders',
];

export const SERVICE_OPTIONS = ['Solar', 'Electricity', 'Gas', 'Water', 'Fixtures'];
