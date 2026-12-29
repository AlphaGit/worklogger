import { beforeEach, describe, expect, jest, test } from '@jest/globals';
import type { IInput } from './app/inputs/IInput';
import type { IAppConfiguration, Worklog, WorklogSet } from './app/models';
import { FromNow, Unit } from './app/models/RelativeTime';
import type { IActionWithCondition } from './app/services/actionLoader';
import type { ParsedTimeFrame } from './app/services/configurationProcessor';
import type { OutputWithCondition } from './app/services/OutputWithCondition';

const mockedLoadJson = jest.fn() as jest.MockedFunction<(path: string) => Promise<IAppConfiguration>>;
const mockedGetProcessedConfiguration = jest.fn() as jest.MockedFunction<(config: IAppConfiguration) => ParsedTimeFrame>;
const mockedLoadInputs = jest.fn() as jest.MockedFunction<(...args: unknown[]) => Promise<IInput[]>>;
const mockedLoadActionsAndConditions = jest.fn() as jest.MockedFunction<(...args: unknown[]) => Promise<IActionWithCondition[]>>;
const mockedLoadOutputs = jest.fn() as jest.MockedFunction<(...args: unknown[]) => Promise<OutputWithCondition[]>>;

jest.mock('./app/services/FileLoader/LocalFileLoader', () => ({
    LocalFileLoader: jest.fn().mockImplementation(() => ({
        loadJson: mockedLoadJson,
    })),
}));

jest.mock('./app/services/FileLoader/S3FileLoader', () => ({
    S3FileLoader: jest.fn().mockImplementation(() => ({
        loadJson: mockedLoadJson,
    })),
}));

jest.mock('./app/services/Logger', () => ({
    LoggerCategory: { App: 'app' },
    configureLogger: jest.fn(),
    getLogger: jest.fn(() => ({
        level: '',
        trace: jest.fn(),
        debug: jest.fn(),
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
    })),
}));

jest.mock('./app/services/configurationProcessor', () => ({
    getProcessedConfiguration: mockedGetProcessedConfiguration,
}));

jest.mock('./app/services/inputLoader', () => ({
    loadInputs: mockedLoadInputs,
}));

jest.mock('./app/services/actionLoader', () => ({
    loadActionsAndConditions: mockedLoadActionsAndConditions,
}));

jest.mock('./app/services/outputLoader', () => ({
    loadOutputs: mockedLoadOutputs,
}));

import { start } from './start';

const timeFrame: ParsedTimeFrame = {
    start: new Date('2025-01-01T00:00:00.000Z'),
    end: new Date('2025-01-02T00:00:00.000Z'),
    timeZone: 'America/Vancouver',
};

const sampleConfig: IAppConfiguration = {
    options: {
        minimumLoggableTimeSlotInMinutes: 15,
        timeZone: 'America/Vancouver',
        timePeriod: {
            begin: { fromNow: FromNow.This, unit: Unit.Day },
            end: { fromNow: FromNow.Next, unit: Unit.Day },
        },
    },
    inputs: [],
    log4js: {
        appenders: {},
        categories: { default: { appenders: [], level: 'info' } },
    },
    transformations: [],
    outputs: [],
};

function createWorklog(): Worklog {
    return {
        toOneLinerString: () => 'sample worklog',
        toString: () => 'sample worklog',
    } as unknown as Worklog;
}

describe('start', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockedLoadJson.mockResolvedValue(sampleConfig);
        mockedGetProcessedConfiguration.mockReturnValue(timeFrame);
    });

    test('loads all inputs, actions, and outputs before calling getWorkLogs', async () => {
        const events: string[] = [];

        const input: IInput = {
            name: 'test-input',
            getWorkLogs: jest.fn(async () => {
                events.push('getWorkLogs');
                return [createWorklog()];
            }),
        };

        const actionWithCondition = {
            action: {
                apply: jest.fn(() => {
                    events.push('action.apply');
                }),
            },
            condition: {
                isSatisfiedBy: jest.fn(() => true),
            },
        } as unknown as IActionWithCondition;

        const outputWithCondition = {
            output: {
                outputWorklogSet: jest.fn(async (worklogSet: WorklogSet) => {
                    events.push(`output:${worklogSet.worklogs.length}`);
                }),
            },
            condition: {
                isSatisfiedBy: jest.fn(() => {
                    events.push('output.condition');
                    return true;
                }),
            },
            excludeFromNonProcessedWarning: false,
        } as unknown as OutputWithCondition;

        mockedLoadInputs.mockImplementation(async () => {
            events.push('loadInputs');
            return [input];
        });
        mockedLoadActionsAndConditions.mockImplementation(async () => {
            events.push('loadActionsAndConditions');
            return [actionWithCondition];
        });
        mockedLoadOutputs.mockImplementation(async () => {
            events.push('loadOutputs');
            return [outputWithCondition];
        });

        await start({ s3: '', c: 'configuration.json' });

        expect(events).toEqual([
            'loadInputs',
            'loadActionsAndConditions',
            'loadOutputs',
            'getWorkLogs',
            'action.apply',
            'output.condition',
            'output:1',
            'output.condition',
        ]);
    });

    test('fails on invalid action configuration before calling getWorkLogs', async () => {
        const getWorkLogs = jest.fn(async () => [createWorklog()]);
        mockedLoadInputs.mockResolvedValue([{ name: 'test-input', getWorkLogs }]);
        mockedLoadActionsAndConditions.mockRejectedValue(new Error('Action Unknown not recognized.'));

        await expect(start({ s3: '', c: 'configuration.json' })).rejects.toThrow('Action Unknown not recognized.');

        expect(getWorkLogs).not.toHaveBeenCalled();
        expect(mockedLoadOutputs).not.toHaveBeenCalled();
    });

    test('fails on invalid output/formatter/condition configuration before calling getWorkLogs', async () => {
        const getWorkLogs = jest.fn(async () => [createWorklog()]);
        mockedLoadInputs.mockResolvedValue([{ name: 'test-input', getWorkLogs }]);
        mockedLoadActionsAndConditions.mockResolvedValue([]);
        mockedLoadOutputs.mockRejectedValue(new Error('Formatter Unknown not recognized.'));

        await expect(start({ s3: '', c: 'configuration.json' })).rejects.toThrow('Formatter Unknown not recognized.');

        expect(getWorkLogs).not.toHaveBeenCalled();
    });

    test('fails on invalid input configuration before loading actions or outputs', async () => {
        mockedLoadInputs.mockRejectedValue(new Error('Input Unknown not recognized.'));

        await expect(start({ s3: '', c: 'configuration.json' })).rejects.toThrow('Input Unknown not recognized.');

        expect(mockedLoadActionsAndConditions).not.toHaveBeenCalled();
        expect(mockedLoadOutputs).not.toHaveBeenCalled();
    });
});
