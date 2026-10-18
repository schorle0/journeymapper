import { describe, expect, it } from 'vitest';

import { apiErrorResult, inputErrorResult, toolError, toolResult } from './format.js';

// How tools answer (MCP-CONTRACT 7.5).

describe('toolResult', () => {
  it('gives the sentence, a blank line and the result as two-space JSON, plus the result as structured content', () => {
    const result = { journeyId: '01J', issues: [{ rule: 'x' }] };
    expect(toolResult("'Hospital discharge' has 1 lint warning.", result)).toStrictEqual({
      content: [
        {
          type: 'text',
          text:
            "'Hospital discharge' has 1 lint warning.\n\n" +
            '{\n  "journeyId": "01J",\n  "issues": [\n    {\n      "rule": "x"\n    }\n  ]\n}',
        },
      ],
      structuredContent: result,
    });
  });
});

describe('toolError', () => {
  it('gives the message alone when there are no issues', () => {
    expect(toolError('Something is wrong.')).toStrictEqual({
      isError: true,
      content: [{ type: 'text', text: 'Something is wrong.' }],
    });
  });

  it('puts each issue on its own line after the message', () => {
    expect(
      toolError('The suggestion has 2 problems.', [{ message: 'First.' }, { message: 'Second.' }]),
    ).toStrictEqual({
      isError: true,
      content: [{ type: 'text', text: 'The suggestion has 2 problems.\nFirst.\nSecond.' }],
    });
  });
});

describe('apiErrorResult', () => {
  it('passes the server message and its issues through', () => {
    expect(
      apiErrorResult({
        status: 422,
        code: 'INVALID_SUGGESTION',
        message: 'The suggestion has 1 problem, so nothing was filed. Fix it and send it again.',
        issues: [
          {
            index: 0,
            path: 'element.stageId',
            code: 'UNKNOWN_PLACEHOLDER',
            message: 'Command 1 (addElement "Call"), element.stageId: "$x" isn\'t defined.',
          },
        ],
      }),
    ).toStrictEqual({
      isError: true,
      content: [
        {
          type: 'text',
          text:
            'The suggestion has 1 problem, so nothing was filed. Fix it and send it again.\n' +
            'Command 1 (addElement "Call"), element.stageId: "$x" isn\'t defined.',
        },
      ],
    });
  });

  it('gives the network message as it is', () => {
    expect(
      apiErrorResult({ status: 0, code: 'NETWORK', message: "Can't reach journeymapper." }),
    ).toStrictEqual({
      isError: true,
      content: [{ type: 'text', text: "Can't reach journeymapper." }],
    });
  });
});

describe('inputErrorResult', () => {
  it('names the tool and lists each problem with where it is', () => {
    expect(
      inputErrorResult('get_blueprint_context', [
        { path: ['depth'], message: 'Too big: expected number to be <=4' },
        { path: ['focus', 'id'], message: 'must be a 26-character ULID' },
        { path: ['commands', 3, 'type'], message: 'Invalid input' },
        { path: [], message: 'Unrecognized key: "extra"' },
      ]),
    ).toStrictEqual({
      isError: true,
      content: [
        {
          type: 'text',
          text: [
            "The input for get_blueprint_context isn't valid, so nothing was done. Fix it and call get_blueprint_context again.",
            'depth: Too big: expected number to be <=4',
            'focus.id: must be a 26-character ULID',
            'commands[3].type: Invalid input',
            'input: Unrecognized key: "extra"',
          ].join('\n'),
        },
      ],
    });
  });
});
