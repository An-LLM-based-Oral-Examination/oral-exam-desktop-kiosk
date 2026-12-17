import { useExamText } from '../i18n/exam'
/** The entire ordered list is one voice response, not separate answer items. */
export function WordReadingPrompt({ words }: { words: readonly string[] }) {
  const t = useExamText()
  return <div className="word-reading">
    <h2>{t('Đọc số thứ tự và từ tương ứng', 'Read each number and the word next to it')}</h2>
    <ol aria-label={t('Từ cần đọc', 'Words to read')} lang="en">
      {words.map((word, index) => (
        <li key={index}>
          <span aria-hidden="true">{index + 1}</span>
          <strong>{word}</strong>
        </li>
      ))}
    </ol>
  </div>
}
