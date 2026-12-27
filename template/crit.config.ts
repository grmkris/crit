/**
 * Everything that differs from one project's crit to the next. Fill in every value before the first deploy (SKILL.md
 * walks through it, settings.ts explains each one); nothing else in this folder names a project. No secrets belong here.
 */
import type { SiteConfig } from './settings.ts'

export const site: SiteConfig = {
  name: 'example-crit',
  title: 'Example team',
  lead: 'Our working posts: research, spikes, plans and reviews.',
  account: '00000000000000000000000000000000',
  domain: undefined,
  access: { kind: 'none' },
  publicPages: false,
  outsiders: 'view',
  expiryDays: 0,
  linkDays: 30,
  names: {},
  credentials: '.local/cloud.env',
  publishEnv: '.local/crit.env',
}
