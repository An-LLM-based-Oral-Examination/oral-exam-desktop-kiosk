import type { CSSProperties } from 'react'

type ExamIconName = 'book' | 'mic' | 'write' | 'headphones' | 'chevron' | 'chevronDown' | 'doubleChevron' | 'grip' | 'shield' | 'check' | 'stop'

const paths: Record<ExamIconName, string> = {
  book: 'M4 4h6a3 3 0 0 1 3 3v14a4 4 0 0 0-4-3H4V4Zm16 0h-4a3 3 0 0 0-3 3v14a4 4 0 0 1 4-3h3V4Z',
  mic: 'M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0V5Zm-3 6v1a6 6 0 0 0 12 0v-1M12 18v4m-3 0h6',
  write: 'm16 3 5 5-12 12-6 1 1-6L16 3Zm-3 3 5 5M4 7H2v15h15v-2',
  headphones: 'M4 14v-2a8 8 0 0 1 16 0v2M4 13H2v7h5v-7H4Zm16 0h2v7h-5v-7h3Z',
  chevron: 'm8 5 7 7-7 7',
  chevronDown: 'm6 9 6 6 6-6',
  doubleChevron: 'm5 6 6 6-6 6m8-12 6 6-6 6',
  grip: 'M9 5v14M15 5v14',
  shield: 'm12 2 9 4v6c0 5-9 10-9 10S3 17 3 12V6l9-4Zm-4 10 3 3 5-6',
  check: 'm5 12 4 4L19 6',
  stop: 'M6 6h12v12H6Z',
}

export function ExamIcon({ name, size = 20, style }: { name: ExamIconName; size?: number; style?: CSSProperties }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={style}>
    <path d={paths[name]} />
  </svg>
}
