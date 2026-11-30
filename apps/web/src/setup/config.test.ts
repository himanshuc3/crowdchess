import { describe, expect, it } from 'vitest'
import { buildCreateRequest, defaultConfig, defaultRoundSeconds, LICHESS_USERNAME } from './config'

const valid = { ...defaultConfig, streamerLichessUsername: 'magnus_c' }

describe('buildCreateRequest', () => {
  it('builds a request in the API’s shape from the form values', () => {
    expect(buildCreateRequest({ ...valid, roundDurationSeconds: 30, gracePeriodSeconds: 3, tieBreak: 'DETERMINISTIC', maxCandidatesPerRound: 10 }, { id: 'live1', title: 'Chess vs chat' })).toEqual({
      mode: 'DEMOCRACY',
      youtubeBroadcastId: 'live1',
      youtubeBroadcastTitle: 'Chess vs chat',
      settings: {
        roundDurationSeconds: 30,
        gracePeriodSeconds: 3,
        tieBreak: 'DETERMINISTIC',
        chaosWeighting: 'UNIFORM',
        noProposalBehavior: 'SKIP',
        maxCandidatesPerRound: 10,
        streamerLichessUsername: 'magnus_c',
      },
    })
  })

  it('builds a Chaos request with its weighting', () => {
    const request = buildCreateRequest({ ...valid, mode: 'CHAOS', chaosWeighting: 'WEIGHTED', roundDurationSeconds: 12 }, null)
    expect(request.mode).toBe('CHAOS')
    expect(request.settings).toMatchObject({ chaosWeighting: 'WEIGHTED', roundDurationSeconds: 12 })
  })

  it('Chaos rounds are shorter by default than the other modes’', () => {
    expect(defaultRoundSeconds('CHAOS')).toBe(12)
    expect(defaultRoundSeconds('DEMOCRACY')).toBe(20)
    expect(defaultRoundSeconds('BATTLE_ROYALE')).toBe(20)
  })

  it('builds a Battle Royale request with the same settings', () => {
    const request = buildCreateRequest({ ...valid, mode: 'BATTLE_ROYALE' }, { id: 'live1', title: 'Chess vs chat' })
    expect(request.mode).toBe('BATTLE_ROYALE')
    expect(request.settings).toMatchObject({ roundDurationSeconds: 20, streamerLichessUsername: 'magnus_c' })
  })

  it('leaves the broadcast out when there is none', () => {
    expect(buildCreateRequest(valid, null)).not.toHaveProperty('youtubeBroadcastId')
  })

  it('turns the "end the session" switch into the API’s ABORT behaviour', () => {
    expect(buildCreateRequest({ ...valid, endIfNoProposals: true }, null).settings?.noProposalBehavior).toBe('ABORT')
    expect(buildCreateRequest({ ...valid, endIfNoProposals: false }, null).settings?.noProposalBehavior).toBe('SKIP')
  })

  it('trims the username', () => {
    expect(buildCreateRequest({ ...valid, streamerLichessUsername: '  magnus_c ' }, null).settings?.streamerLichessUsername).toBe('magnus_c')
  })

  it('refuses values the server would refuse', () => {
    expect(() => buildCreateRequest({ ...valid, roundDurationSeconds: 1.5 }, null)).toThrow()
    expect(() => buildCreateRequest({ ...valid, roundDurationSeconds: -3 }, null)).toThrow()
    expect(() => buildCreateRequest({ ...valid, streamerLichessUsername: '' }, null)).toThrow()
  })

  it('the defaults come from the shared contract, so they match the server’s', () => {
    expect(defaultConfig).toMatchObject({ roundDurationSeconds: 20, gracePeriodSeconds: 5, tieBreak: 'RANDOM', endIfNoProposals: false, maxCandidatesPerRound: 50 })
  })
})

describe('LICHESS_USERNAME', () => {
  it.each(['magnus_c', 'DrNykterstein', 'a1', 'user-name', 'x'.repeat(20)])('accepts %s', (name) => expect(LICHESS_USERNAME.test(name)).toBe(true))
  it.each(['', 'a', '-abc', '_abc', 'has space', 'x'.repeat(21), 'émile', 'a/b', '<script>'])('rejects %j', (name) => expect(LICHESS_USERNAME.test(name)).toBe(false))
})
