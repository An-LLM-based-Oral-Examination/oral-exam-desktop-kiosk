import type { QuestionPresentation } from '../utils/question-presentation'
import { TtsFormattedText } from './TtsFormattedText'

export function RoleplayCard({ content, presentation }: { content: string; presentation: QuestionPresentation }) {
  const { studentRole, examinerRole, cues } = presentation
  return <div className="role-card">
    {(studentRole || examinerRole) && <dl className="role-participants">
      {studentRole && <div><dt>Vai của bạn</dt><dd>{studentRole}</dd></div>}
      {examinerRole && <div><dt>Vai của giám khảo AI</dt><dd>{examinerRole}</dd></div>}
    </dl>}
    <h3>Tình huống</h3>
    <p className="practice-question-prompt"><TtsFormattedText text={content} /></p>
    {cues && cues.length > 0 && <>
      <h3>Gợi ý hội thoại</h3>
      <ul>{cues.map((cue, index) => <li key={index}><TtsFormattedText text={cue} /></li>)}</ul>
    </>}
  </div>
}
