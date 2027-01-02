import { recordAnswerReceipt } from './submission-receipts'
import {
  ApiClient,
  ApiProblemError,
  classifyByodConflict,
  isAudioVerificationFailure,
  isSectionLockedError,
  isSlotLockedError,
  isSubmissionAlreadyExistsError,
  isTicketLockedError,
} from './api'
import {
  buildTurnDraftKey,
  deletePendingAntiCheatLog,
  deleteTurnDraft,
  takeBackupKey,
  loadLocalTakeTimes,
  loadPendingAntiCheatLogs,
  loadTicketTurnDrafts,
  isUnconfirmedTake,
  saveTurnDraft,
} from './offline-draft'
import type {
  ExamAntiCheatLogResponse,
} from '../types/anti-cheat.types'
import type {
  AudioUploadAuthorization,
  ByodConflictCode,
  StudentWorkstationTicket,
  SubmitQuestionAnswerResponse,
} from '../types/official-exam.types'
import type {
  TurnDraft,
  TurnDraftMetadata,
  TurnDraftStage,
} from '../types/offline-draft.types'
import { retryOnce, sha256HexAndBase64 } from '../utils/crypto'
import { hasLegacySelection } from '../utils/recording-policy'
import { roleplayDecision } from './roleplay-journal'
import { recordingDeadline } from '../utils/section-runtime'
import { isTimedRoleplay, resolveQuestionPolicy } from '../utils/question-policy'
import { waitForDevelopmentDelay } from '../utils/development-delay'

const developmentMode = typeof __KIOSK_DEVELOPMENT__ !== 'undefined' && __KIOSK_DEVELOPMENT__
const developmentTurnSyncDelayMs = typeof __KIOSK_TURN_SYNC_DELAY_MS__ === 'undefined'
  ? ''
  : __KIOSK_TURN_SYNC_DELAY_MS__

export interface ExecuteTurnUploadAndSubmitParams {
  apiClient: Pick<
    ApiClient,
    'createQuestionAudioUploadAuthorization' | 'uploadAudio' | 'submitQuestionAnswer'
  >
  ticket: StudentWorkstationTicket
  questionId: string
  questionItemId?: string | null
  followUpIndex: number
  parentSubmissionId: string | null
  followUpPrompt: string | null
  audio: Blob
  rawVoiceTranscript: string | null
  finalTranscript: string
  timestampsWhisper?: string | null
  isManuallyEdited: boolean
  timeSpentSeconds: number
  nowMs?: number
  resume?: Partial<
    Pick<
      TurnDraftMetadata,
      | 'seal'
      | 'deviceId'
      | 'sectionId'
      | 'structureSlotId'
      | 'queued'
      | 'reviewCount'
      | 'selectedTakeNumber'
      | 'expectedRecordingCount'
      | 'draftKey'
      | 'stage'
      | 'objectKey'
      | 'sha256'
      | 'sha256Base64'
      | 'uploadAuthorization'
      | 'recordingLeaseToken'
      | 'deliveryStartedAt'
      | 'createdAt'
      | 'timestampsWhisper'
    >
  >
}

export interface FlushPendingTurnDraftsParams {
  apiClient: Pick<
    ApiClient,
    | 'createQuestionAudioUploadAuthorization'
    | 'uploadAudio'
    | 'submitQuestionAnswer'
    | 'requestNextFollowUp'
    | 'getTicketState'
  >
  ticket: StudentWorkstationTicket
  postShift?: boolean
  queuedOnly?: boolean
  onlySectionId?: string
  canSend?: (draft: TurnDraft) => boolean
  onRejected?: (draft: TurnDraft, error: unknown) => Promise<void>
  onAccepted?: (draft: TurnDraft, answer: SubmitQuestionAnswerResponse) => void
  onTakeAccepted?: (key: string, count: number, audio: Blob) => void
  requestFollowUp: boolean
  nowMs?: number
  onDraftsCountChange?: (count: number) => void
  onByodConflict?: (code: ByodConflictCode, error: unknown) => void
  onTicketLocked?: (error: unknown) => void
  onSectionLocked?: (sectionId: string | null, error: unknown) => void | Promise<void>
}

export interface FlushPendingAntiCheatLogsParams {
  apiClient: Pick<ApiClient, 'logAntiCheat'>
  ticketId: string
  onByodConflict?: (code: ByodConflictCode, error: unknown) => void
  onTicketLocked?: (response: ExamAntiCheatLogResponse | null, error?: unknown) => void
  onBlurCountSync?: (blurCount: number) => void
}

function isUploadAuthorizationValid(
  authorization: AudioUploadAuthorization | null | undefined,
  nowMs: number,
): authorization is AudioUploadAuthorization {
  if (!authorization || !authorization.uploadUrl || !authorization.objectKey) {
    return false
  }
  const expiresAtMs = Date.parse(authorization.expiresAt)
  return Number.isFinite(expiresAtMs) && expiresAtMs - nowMs > 15_000
}

function isTransientError(error: unknown): boolean {
  if (!(error instanceof ApiProblemError)) return true
  return error.status === 0 || error.status === 408 || error.status === 429 || error.status >= 500
}

async function uploadAudioWith412Recovery(
  apiClient: Pick<ApiClient, 'createQuestionAudioUploadAuthorization' | 'uploadAudio'>,
  ticketId: string,
  questionId: string,
  questionItemId: string | null,
  followUpIndex: number,
  sha256Base64: string,
  authorization: AudioUploadAuthorization,
  audio: Blob,
  usedCachedAuthorization: boolean,
  expectedRecordingCount: number | undefined,
  seal: TurnDraftMetadata['seal'],
  onAuthorizationRefreshed: (fresh: AudioUploadAuthorization) => Promise<void>,
): Promise<AudioUploadAuthorization> {
  const putAudio = (authz: AudioUploadAuthorization) => apiClient.uploadAudio(authz, audio)

  const requestFreshAuthorization = async (): Promise<AudioUploadAuthorization> => {
    const freshAuthorization = await retryOnce(() =>
      apiClient.createQuestionAudioUploadAuthorization(
        ticketId,
        questionId,
        followUpIndex,
        sha256Base64,
        questionItemId,
        expectedRecordingCount, seal,
      ),
    )
    await onAuthorizationRefreshed(freshAuthorization)
    return freshAuthorization
  }

  const putWith412Recovery = async (
    authz: AudioUploadAuthorization,
  ): Promise<AudioUploadAuthorization> => {
    try {
      await putAudio(authz)
      return authz
    } catch (uploadError) {
      if (!(uploadError instanceof ApiProblemError) || uploadError.status !== 412) {
        throw uploadError
      }
      // 412 nghĩa là object key đã tồn tại trên R2 nhưng KHÔNG chứng minh được nội dung khớp SHA-256
      // của bản ghi âm hiện tại (key bất biến theo câu hỏi nên hay gặp lại bản nháp cũ). Không được coi
      // là thành công: xin authorization mới (backend xoá object nháp trước khi presign) rồi ghi lại.
      const freshAuthorization = await requestFreshAuthorization()
      await putAudio(freshAuthorization)
      return freshAuthorization
    }
  }

  try {
    return await putWith412Recovery(authorization)
  } catch (firstError) {
    if (
      usedCachedAuthorization &&
      firstError instanceof ApiProblemError &&
      firstError.status === 403
    ) {
      return await putWith412Recovery(await requestFreshAuthorization())
    }

    if (!isTransientError(firstError)) {
      throw firstError
    }

    await new Promise((resolve) => globalThis.setTimeout(resolve, 600))
    try {
      await putAudio(authorization)
      return authorization
    } catch {
      throw firstError
    }
  }
}

export async function executeTurnUploadAndSubmit({
  apiClient,
  ticket,
  questionId,
  questionItemId = null,
  followUpIndex,
  parentSubmissionId,
  followUpPrompt,
  audio,
  rawVoiceTranscript,
  finalTranscript,
  timestampsWhisper,
  isManuallyEdited,
  timeSpentSeconds,
  nowMs = Date.now(),
  resume,
}: ExecuteTurnUploadAndSubmitParams): Promise<SubmitQuestionAnswerResponse> {
  if (resume && isUnconfirmedTake(resume)) throw new Error('Recording confirmation required')
  if (resume?.deviceId && resume.deviceId !== ticket.deviceId) throw new Error('Invalid recording scope')
  await waitForDevelopmentDelay(
    developmentMode,
    developmentTurnSyncDelayMs,
  )
  const draftKey = resume?.draftKey ?? buildTurnDraftKey(ticket.id, questionId, followUpIndex, questionItemId)
  const question = ticket.questions.find((candidate) => candidate.questionId === questionId)
  const createdAt = resume?.createdAt ?? new Date(nowMs).toISOString()
  const effectiveTimestampsWhisper = timestampsWhisper ?? resume?.timestampsWhisper ?? null

  let stage: TurnDraftStage = resume?.stage ?? 'RECORDED'
  let objectKey: string | null = resume?.objectKey ?? null
  let sha256: string | null = resume?.sha256 ?? null
  let sha256Base64: string | null = resume?.sha256Base64 ?? null
  let uploadAuthorization: AudioUploadAuthorization | null = resume?.uploadAuthorization ?? null
  let recordingLeaseToken: string | null =
    resume?.recordingLeaseToken ?? uploadAuthorization?.recordingLeaseToken ?? null

  const digestPair = await sha256HexAndBase64(audio)
  const resumeDigestMismatch = Boolean(
    (sha256 && sha256 !== digestPair.hex) ||
    (sha256Base64 && sha256Base64 !== digestPair.base64),
  )
  if (resumeDigestMismatch) {
    if (resume?.queued || resume?.seal || resume?.reviewCount) {
      throw new Error('Audio draft integrity verification failed.')
    }
    if (stage === 'AUDIO_UPLOADED') {
      throw new Error('Audio draft integrity verification failed after upload.')
    }
    stage = 'RECORDED'
    objectKey = null
    uploadAuthorization = null
  }
  sha256 = digestPair.hex
  sha256Base64 = digestPair.base64

  if (
    stage === 'UPLOAD_AUTHORIZED' &&
    uploadAuthorization &&
    objectKey &&
    uploadAuthorization.objectKey !== objectKey
  ) {
    stage = 'RECORDED'
    objectKey = null
    uploadAuthorization = null
  }

  const seal = (!resumeDigestMismatch && resume?.seal) || (typeof window !== 'undefined'
    ? await window.kioskApi?.sealAnswer?.(ticket.id, questionId, questionItemId ?? null, sha256, undefined, followUpIndex, parentSubmissionId).catch(() => undefined)
    : undefined)
  if (seal && isTimedRoleplay(question) && ((seal.followUpIndex ?? 0) !== followUpIndex ||
      (seal.parentSubmissionId ?? null) !== (parentSubmissionId ?? null))) throw new Error('Invalid recording scope')
  const localCount = resume?.reviewCount
  const legacySelection = !localCount && hasLegacySelection(question, questionItemId, followUpIndex)
    && (resume?.expectedRecordingCount ?? 0) > 0
  const saveStage = async (key = draftKey) => {
    const nowIso = new Date(Date.now()).toISOString()
    await saveTurnDraft({
      metadata: {
        draftKey: key, seal, deviceId: resume?.deviceId ?? ticket.deviceId ?? undefined,
        ticketId: ticket.id,
        shiftId: ticket.shiftId,
        studentId: ticket.studentId,
        questionId,
        questionItemId,
        sectionId: question?.sectionId ?? resume?.sectionId ?? null,
        structureSlotId: question?.structureSlotId ?? resume?.structureSlotId ?? null,
        followUpIndex,
        parentSubmissionId,
        followUpPrompt,
        initialVoiceTranscript: rawVoiceTranscript,
        transcriptWhisper: finalTranscript,
        timestampsWhisper: effectiveTimestampsWhisper,
        timeSpentSeconds,
        isManuallyEdited,
        objectKey,
        sha256,
        sha256Base64,
        uploadAuthorization,
        recordingLeaseToken,
        stage,
        deliveryStartedAt: resume?.deliveryStartedAt ?? new Date(nowMs).toISOString(),
        queued: resume?.queued,
        reviewCount: localCount,
        selectedTakeNumber: resume?.selectedTakeNumber ?? localCount,
        expectedRecordingCount: resume?.expectedRecordingCount,
        createdAt,
        updatedAt: nowIso,
      },
      audio,
    })
  }

  if (stage === 'RECORDED') {
    await saveStage()
  }

  try {
    if (stage !== 'AUDIO_UPLOADED' || !objectKey) {
      let usedCachedAuthorization = false
      if (stage === 'UPLOAD_AUTHORIZED' && isUploadAuthorizationValid(uploadAuthorization, nowMs)) {
        usedCachedAuthorization = true
      } else {
        uploadAuthorization = await retryOnce(() =>
          apiClient.createQuestionAudioUploadAuthorization(
            ticket.id,
            questionId,
            followUpIndex,
            sha256Base64,
            questionItemId,
            resume?.expectedRecordingCount, seal,
          ),
        )
        recordingLeaseToken = uploadAuthorization.recordingLeaseToken ?? recordingLeaseToken
        stage = 'UPLOAD_AUTHORIZED'
        objectKey = uploadAuthorization.objectKey
        await saveStage()
      }

      uploadAuthorization = await uploadAudioWith412Recovery(
        apiClient,
        ticket.id,
        questionId,
        questionItemId,
        followUpIndex,
        sha256Base64,
        uploadAuthorization,
        audio,
        usedCachedAuthorization,
        resume?.expectedRecordingCount, seal,
        async (freshAuthorization) => {
          uploadAuthorization = freshAuthorization
          recordingLeaseToken = freshAuthorization.recordingLeaseToken ?? recordingLeaseToken
          objectKey = freshAuthorization.objectKey
          stage = 'UPLOAD_AUTHORIZED'
          await saveStage()
        },
      )

      stage = 'AUDIO_UPLOADED'
      objectKey = uploadAuthorization.objectKey
      uploadAuthorization = null
      await saveStage()
    }

    const localTakeTimesUtc = localCount ? await loadLocalTakeTimes(ticket.id, draftKey, localCount).catch(() => undefined) : undefined
    const response = await retryOnce(() =>
      apiClient.submitQuestionAnswer(ticket.id, questionId, {
        ...(seal ? { seal } : {}),
        ...(localCount ? { localRecordingCount: localCount, confirmedTakeNumber: resume?.selectedTakeNumber ?? localCount, localTakeTimesUtc } : {}),
        followUpIndex,
        parentSubmissionId,
        questionItemId,
        audioObjectKey: objectKey!,
        audioHashSha256: sha256!,
        initialVoiceTranscript: rawVoiceTranscript,
        transcriptWhisper: finalTranscript,
        timestampsWhisper: effectiveTimestampsWhisper,
        timeSpentSeconds,
        isManuallyEdited,
        recordingLeaseToken,
      }),
      // A replacement already has a durable upload. Reuse that same lease after a short disconnect.
      legacySelection ? 4000 : 600,
    )

    if (response.audioHashSha256?.toLowerCase() !== digestPair.hex) {
      throw new Error('Audio receipt mismatch')
    }
    if (response.ticketId !== ticket.id || response.questionId !== questionId || response.followUpIndex !== followUpIndex ||
        (response.questionItemId ?? null) !== (questionItemId ?? null)) throw new Error('Unexpected audio receipt')
    await recordAnswerReceipt(ticket.id, draftKey, digestPair.hex, response.submissionId, audio)
    stage = 'ANSWER_SUBMITTED'
    if (legacySelection && response.recordingCount) {
      await saveStage(takeBackupKey(draftKey, response.recordingCount)).catch(() => undefined)
    }
    await deleteTurnDraft(draftKey, digestPair.hex)
    return response
  } catch (turnError) {
    // Draft từng đánh dấu AUDIO_UPLOADED nhưng backend không xác minh được object trên R2 (thiếu file,
    // sai định dạng hoặc lệch SHA-256). Giữ stage này sẽ khiến mọi lần thử lại đều bỏ qua bước ghi âm
    // và lặp lại đúng lỗi đó, nên phải quay về RECORDED để lần sau upload lại từ đầu.
    if (stage === 'AUDIO_UPLOADED' && (isAudioVerificationFailure(turnError) || (turnError instanceof ApiProblemError && turnError.status === 404))) {
      stage = 'RECORDED'
      objectKey = null
      uploadAuthorization = null
    }
    await saveStage().catch(() => undefined)
    throw turnError
  }
}

export async function flushPendingTurnDraftsQueue({
  apiClient,
  ticket,
  requestFollowUp,
  onTakeAccepted,
  onAccepted, canSend, onRejected,
  queuedOnly, postShift,
  onlySectionId,
  nowMs = Date.now(),
  onDraftsCountChange,
  onByodConflict,
  onTicketLocked,
  onSectionLocked,
}: FlushPendingTurnDraftsParams): Promise<void> {
  const drafts: TurnDraft[] = await loadTicketTurnDrafts(ticket.id)
  onDraftsCountChange?.(drafts.filter(d => !isUnconfirmedTake(d.metadata)).length)
  if (drafts.length === 0) return

  for (const draft of drafts) {
    const { metadata, audio } = draft
    if (onlySectionId && (metadata.sectionId ?? ticket.questions.find(q => q.questionId === metadata.questionId)?.sectionId) !== onlySectionId) continue
    if (queuedOnly && !metadata.queued && !(postShift && metadata.seal)) continue
    if (isUnconfirmedTake(metadata)) continue
    if (canSend && !canSend(draft)) {
      if (queuedOnly) continue
      throw new Error('Pending review')
    }
    if (audio.size === 0) {
      throw new Error('Empty recording · Vui lòng báo Giám thị.')
    }

    const question = ticket.questions.find(q => q.questionId === metadata.questionId)
    const dialogue = isTimedRoleplay(question) || !!metadata.seal?.followUpIndex
    const syncOnly = ticket.resumeState === 'SYNC_ONLY' || ticket.resumeState === 'SEALED_SYNC'
    const canContinue = async () => !dialogue || (!syncOnly && !question?.roleplayFinished &&
      nowMs < (recordingDeadline(ticket, metadata.sectionId, metadata.structureSlotId) ?? Infinity) &&
      !await roleplayDecision(ticket.id, metadata.questionId))
    const reconcile = async () => {
      const state = await apiClient.getTicketState(ticket.id)
      if (state.ticketId !== ticket.id) {
        if (dialogue) throw new Error('Invalid recording scope')
        return false
      }
      const receipt = state.followUps.find(row => row.questionId === metadata.questionId &&
        row.followUpIndex === metadata.followUpIndex &&
        (row.questionItemId ?? null) === (metadata.questionItemId ?? null))
      if (!receipt) return false
      const { hex } = await sha256HexAndBase64(audio)
      if (!receipt.submissionId || receipt.audioHashSha256?.toLowerCase() !== hex ||
          (dialogue && ((receipt.parentSubmissionId ?? null) !== (metadata.parentSubmissionId ?? null) ||
          (metadata.sha256 && metadata.sha256.toLowerCase() !== hex)))) {
        if (dialogue) throw new Error('Roleplay receipt mismatch')
        return false
      }
      const canRequestFollowUp = !!receipt.roleplayResponseMode && !receipt.followUpGenerationStatus?.startsWith('SKIPPED_') &&
        (!state.resumeState || state.resumeState === 'ACTIVE') && await canContinue()
      await recordAnswerReceipt(ticket.id, metadata.draftKey, hex, receipt.submissionId, audio)
      onAccepted?.(draft, { ...receipt, ticketId: ticket.id, status: 'RECORDED', canRequestFollowUp } as SubmitQuestionAnswerResponse)
      await deleteTurnDraft(metadata.draftKey, hex)
      const remaining = await loadTicketTurnDrafts(ticket.id)
      onDraftsCountChange?.(remaining.filter(d => !isUnconfirmedTake(d.metadata)).length)
      return true
    }

    let answerResult: SubmitQuestionAnswerResponse
    try {
      // Only a persisted authorization or upload can have reached Submit before a crash.
      if (dialogue && (metadata.stage !== 'RECORDED' || syncOnly) && await reconcile()) continue
      answerResult = await executeTurnUploadAndSubmit({
        apiClient,
        ticket,
        questionId: metadata.questionId,
        questionItemId: metadata.questionItemId ?? null,
        followUpIndex: metadata.followUpIndex,
        parentSubmissionId: metadata.parentSubmissionId,
        followUpPrompt: metadata.followUpPrompt,
        audio,
        rawVoiceTranscript: metadata.initialVoiceTranscript,
        finalTranscript: metadata.transcriptWhisper,
        timestampsWhisper: metadata.timestampsWhisper,
        isManuallyEdited: metadata.isManuallyEdited,
        timeSpentSeconds: metadata.timeSpentSeconds,
        nowMs,
        resume: {
          seal: metadata.seal,
          deviceId: metadata.deviceId,
          sectionId: metadata.sectionId,
          structureSlotId: metadata.structureSlotId,
          queued: metadata.queued,
          reviewCount: metadata.reviewCount,
          selectedTakeNumber: metadata.selectedTakeNumber,
          expectedRecordingCount: metadata.expectedRecordingCount,
          draftKey: metadata.draftKey,
          stage: metadata.stage,
          objectKey: metadata.objectKey,
          sha256: metadata.sha256,
          sha256Base64: metadata.sha256Base64 ?? null,
          uploadAuthorization: metadata.uploadAuthorization ?? null,
          recordingLeaseToken: metadata.recordingLeaseToken ?? null,
          deliveryStartedAt: metadata.deliveryStartedAt,
          createdAt: metadata.createdAt,
          timestampsWhisper: metadata.timestampsWhisper ?? null,
        },
      })
    } catch (turnError) {
      if (isSubmissionAlreadyExistsError(turnError) && await reconcile()) continue
      await onRejected?.(draft, turnError)
      if (isSectionLockedError(turnError)) {
        await onSectionLocked?.(metadata.sectionId ?? null, turnError)
        const remainingAfterLockedSection = await loadTicketTurnDrafts(ticket.id)
        onDraftsCountChange?.(remainingAfterLockedSection.filter(d => !isUnconfirmedTake(d.metadata)).length)
        continue
      }
      if (isSlotLockedError(turnError)) {
        // A slot can close while its already-recorded answer is still uploading.
        // Retain the encrypted journal until the backend confirms the exact answer;
        // a later recovery flow can reconcile it without losing student evidence.
        await onSectionLocked?.(metadata.sectionId ?? null, turnError)
        const remainingAfterLockedSlot = await loadTicketTurnDrafts(ticket.id)
        onDraftsCountChange?.(remainingAfterLockedSlot.filter(d => !isUnconfirmedTake(d.metadata)).length)
        continue
      }
      if (isTicketLockedError(turnError)) {
        onTicketLocked?.(turnError)
      }
      throw turnError
    }

    if (answerResult.canRequestFollowUp && !await canContinue()) {
      answerResult = { ...answerResult, canRequestFollowUp: false }
    }
    onAccepted?.(draft, answerResult)
    const hasSubsequentFollowUpDraft = drafts.some(
      (candidate) =>
        candidate.metadata.questionId === metadata.questionId &&
        (candidate.metadata.questionItemId ?? null) === (metadata.questionItemId ?? null) &&
        candidate.metadata.followUpIndex === metadata.followUpIndex + 1,
    )


    if (!metadata.reviewCount && hasLegacySelection(question, metadata.questionItemId ?? null, metadata.followUpIndex) && answerResult.recordingCount) {
      onTakeAccepted?.(metadata.draftKey, answerResult.recordingCount, audio)
      continue
    }
    const questionPolicy = question ? resolveQuestionPolicy(question, ticket) : null
    if (
      !metadata.queued && requestFollowUp &&
      questionPolicy?.hasFollowUp === true &&
      answerResult.canRequestFollowUp &&
      !hasSubsequentFollowUpDraft
    ) {
      try {
        await apiClient.requestNextFollowUp(ticket.id, answerResult.submissionId)
      } catch (followUpError) {
        const conflict = classifyByodConflict(followUpError)
        if (conflict) {
          onByodConflict?.(conflict, followUpError)
          throw followUpError
        }
        if (isTicketLockedError(followUpError)) {
          onTicketLocked?.(followUpError)
          throw followUpError
        }
      }
    }
  }

  const remaining = await loadTicketTurnDrafts(ticket.id)
  onDraftsCountChange?.(remaining.filter(d => !isUnconfirmedTake(d.metadata)).length)
}

function extractServerBlurCount(response: ExamAntiCheatLogResponse): number | null {
  if (typeof response.lockThreshold === 'number' && typeof response.remainingStrikes === 'number') {
    return Math.max(0, response.lockThreshold - response.remainingStrikes)
  }
  if (response.eventType === 'WINDOW_BLUR' && typeof response.violationCount === 'number') {
    return Math.max(0, response.violationCount)
  }
  return null
}

export async function flushPendingAntiCheatLogsQueue({
  apiClient,
  ticketId,
  onByodConflict,
  onTicketLocked,
  onBlurCountSync,
}: FlushPendingAntiCheatLogsParams): Promise<number> {
  const pendingLogs = await loadPendingAntiCheatLogs(ticketId)
  let flushedCount = 0

  for (const record of pendingLogs) {
    try {
      const response = await apiClient.logAntiCheat(record.request)
      await deletePendingAntiCheatLog(record.clientEventId)
      flushedCount += 1
      if (response) {
        const serverBlurCount = extractServerBlurCount(response)
        if (serverBlurCount !== null) {
          onBlurCountSync?.(serverBlurCount)
        }
        if (response.isLocked) {
          onTicketLocked?.(response)
          break
        }
      }
    } catch (logError) {
      const conflict = classifyByodConflict(logError)
      if (conflict) {
        onByodConflict?.(conflict, logError)
        throw logError
      }
      if (isTicketLockedError(logError)) {
        await deletePendingAntiCheatLog(record.clientEventId)
        onTicketLocked?.(null, logError)
        throw logError
      }
      if (logError instanceof ApiProblemError && logError.status === 401) {
        break
      }
      if (
        logError instanceof ApiProblemError &&
        logError.status >= 400 &&
        logError.status < 500 &&
        logError.status !== 408 &&
        logError.status !== 429
      ) {
        await deletePendingAntiCheatLog(record.clientEventId)
        continue
      }
      break
    }
  }

  return flushedCount
}
