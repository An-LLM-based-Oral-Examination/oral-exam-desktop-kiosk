import { useExamText } from '../i18n/exam'
import type { QuestionPresentation } from '../utils/question-presentation'
import { TtsFormattedText } from './TtsFormattedText'

export function RoleplayCard({ content, presentation }: { content: string; presentation: QuestionPresentation }) {
  const t = useExamText()
  const { studentRole, examinerRole, cues } = presentation
  return <div className="role-card">
    {(studentRole || examinerRole) && <dl className="role-participants">
      {studentRole && <div><dt>{t('Vai của bạn', 'Your role')}</dt><dd>{studentRole}</dd></div>}
      {examinerRole && <div><dt>{t('Vai của giám khảo AI', 'AI examiner’s role')}</dt><dd>{examinerRole}</dd></div>}
    </dl>}
    <h3>{t('Tình huống', 'Scenario')}</h3>
    <p className="practice-question-prompt"><TtsFormattedText text={content} /></p>
    {cues && cues.length > 0 && <>
      <h3>{t('Gợi ý hội thoại', 'Conversation prompts')}</h3>
      <ul>{cues.map((cue, index) => <li key={index}><TtsFormattedText text={cue} /></li>)}</ul>
    </>}
  </div>
}
