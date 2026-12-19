import { createContext, useContext } from 'react'
import { translateExamMessage } from './messages'

export type ExamLanguage = 'vi' | 'en'

// Workstation tickets carry a course code, but no interface language.
export function examLanguage(courseCode?: string | null): ExamLanguage {
  return /^(ENT|PEN)\d{3}[A-Z]?$/i.test(courseCode?.trim() ?? '') ? 'en' : 'vi'
}

export const ExamLanguageContext = createContext<ExamLanguage>('vi')

const vietnamese = (vi: string, _en: string) => vi
const english = (_vi: string, en: string) => en
export function examText(language: ExamLanguage) {
  return language === 'en' ? english : vietnamese
}

export function useExamText() {
  return examText(useContext(ExamLanguageContext))
}

const unchanged = (message: string) => message
export function useExamMessage() {
  return useContext(ExamLanguageContext) === 'en' ? translateExamMessage : unchanged
}
