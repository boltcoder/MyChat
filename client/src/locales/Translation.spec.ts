import {
  changeLanguageSafely,
  initializeI18n,
  normalizeLocale,
} from './i18n';
import English from './en/translation.json';
import { TranslationKeys } from '~/hooks';
import i18n from './i18n';

describe('i18next translation tests', () => {
  // Ensure i18next is initialized before any tests run
  beforeAll(async () => {
    await initializeI18n();
  });

  afterEach(async () => {
    await changeLanguageSafely('en');
  });

  it('should return the correct translation for a valid key in English', async () => {
    await changeLanguageSafely('en');
    expect(i18n.t('com_ui_examples')).toBe(English.com_ui_examples);
  });

  it('should fallback to English for an invalid language code', async () => {
    // When an invalid language is provided, i18next should fallback to English
    await changeLanguageSafely('invalid-code');
    expect(i18n.t('com_ui_examples')).toBe(English.com_ui_examples);
  });

  it('should return the key itself for an invalid key', async () => {
    await changeLanguageSafely('en');
    expect(i18n.t('invalid-key' as TranslationKeys)).toBe('invalid-key'); // Returns the key itself
  });

  it('should correctly format placeholders in the translation', async () => {
    await changeLanguageSafely('en');
    expect(i18n.t('com_endpoint_default_with_num', { 0: 'John' })).toBe('default: John');
  });

  it('should normalize language selector values to the registered locale', () => {
    expect(normalizeLocale('en-US')).toBe('en');
    expect(normalizeLocale('de-DE')).toBe('en');
    expect(normalizeLocale('fr-FR')).toBe('en');
    expect(normalizeLocale('ar-EG')).toBe('en');
    expect(normalizeLocale('he-IL')).toBe('en');
    expect(normalizeLocale('nl-NL')).toBe('en');
    expect(normalizeLocale('pl-PL')).toBe('en');
    expect(normalizeLocale('uk-UA')).toBe('en');
    expect(normalizeLocale('zh-Hans')).toBe('en');
    expect(normalizeLocale('zh-Hant')).toBe('en');
    expect(normalizeLocale('pt-BR')).toBe('en');
    expect(normalizeLocale('pt-PT')).toBe('en');
  });
});
