import type { RmgEnv, RmgInstance } from './rmg-types.ts';

export interface RmgRuntimeInfoConfig {
    component: string;
    version: string;
    environment: RmgEnv;
    instance: RmgInstance;
}

export type ChannelEventHandler<T> = (data: T, frameId?: string) => void;
