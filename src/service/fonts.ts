import { createCachedPromise, readBlobAsDataURL } from '../util/util.ts';
import channel from './channel.ts';
import type { ChannelEventHandler } from '../util/types';
import logger from './logger.ts';

type FontFaceConfig = {
    source: string;
    descriptors?: FontFaceDescriptors;
};

type FontFaceDefinition = {
    displayName?: string;
    url?: string;
    /**
     * A list of fallback loading options of the font. Each option can be a single
     * FontFace constructor arguments or multiple constructor arguments.
     */
    configs: (FontFaceConfig | FontFaceConfig[])[];
};

type LoadedFont = Omit<FontFaceDefinition, 'configs'> & {
    configs: (FontFaceConfig & { font: FontFace })[];
};

// store
let loadedFonts: Record<string, LoadedFont> = {};
// Deduplicates concurrent first-time loadFont() calls while getAllFonts() is still pending,
// preventing duplicate FontFace registrations in document.fonts.
const pendingLoads = new Map<string, Promise<undefined | LoadedFont>>();
const getLoadedFonts = () => loadedFonts;

// broadcast
const LOAD_REMOTE_FONT = 'LOAD_REMOTE_FONT';
const broadcastRemoteFontLoaded = (family: string, definition: FontFaceDefinition) => {
    channel.postEvent(LOAD_REMOTE_FONT, { family, definition });
};
const onRemoteFontLoaded = (callback: ChannelEventHandler<{ family: string; definition: FontFaceDefinition }>) => {
    channel.onMessage(LOAD_REMOTE_FONT, callback);
};

// utils
const isLocalFont = (config: FontFaceConfig) => config.source.startsWith('local');
const getFontFaceUrl = (config: FontFaceConfig) => {
    const path = config.source.match(/url\(['"](\S+)['"]\)/)?.[1];
    if (!path) {
        throw new Error('Invalid URL in source ' + config.source);
    }
    return new URL(path, window.location.href);
};
// Map JS FontFaceDescriptors keys to valid CSS @font-face descriptor names.
const cssFontDescriptorNames: Record<string, string> = {
    style: 'font-style',
    weight: 'font-weight',
    stretch: 'font-stretch',
    variant: 'font-variant',
    display: 'font-display',
    featureSettings: 'font-feature-settings',
    variationSettings: 'font-variation-settings',
};
const getCssFontFaceRule = (family: string, config: FontFaceConfig) => {
    const declarations = [
        `font-family: '${family}';`,
        `src: ${config.source};`,
        ...Object.entries(config.descriptors ?? {}).map(([key, value]) => {
            const descriptor =
                cssFontDescriptorNames[key] ?? key.replace(/[A-Z]/g, character => `-${character.toLowerCase()}`);
            return `${descriptor}: ${value};`;
        }),
    ];
    return `@font-face {\n${declarations.map(line => `    ${line}`).join('\n')}\n}`;
};

const createGetAllFontsPromise = () =>
    createCachedPromise(() =>
        fetch('/fonts/config.json').then(res => res.json() as Promise<Record<string, FontFaceDefinition>>)
    );

let getAllFontsPromise = createGetAllFontsPromise();
const getAllFonts = (reload?: boolean) => getAllFontsPromise(reload);

// Test-only helper to clear module-level font caches between unit tests so cases stay isolated.
// Not exposed on the public rmgRuntime API.
export const _resetFonts = () => {
    loadedFonts = {};
    pendingLoads.clear();
    getAllFontsPromise = createGetAllFontsPromise();
};

const loadSingleFontFace = async (
    family: string,
    config: FontFaceConfig,
    onRemoteLoaded?: () => void
): Promise<boolean> => {
    try {
        const font = new FontFace(family, config.source, config.descriptors);
        if (isLocalFont(config)) {
            await font.load();
        } else {
            // Remote faces download lazily on demand; handle rejections to avoid unhandled promise errors.
            font.loaded.then(onRemoteLoaded, error => logger.warn(`Failed to load remote font ${family}`, error));
        }
        document.fonts.add(font);
        loadedFonts[family] = { configs: [{ ...config, font }] };
        return true;
    } catch (e) {
        logger.warn(`Failed to load font ${family} with source ${config.source}`, e);
        return false;
    }
};

const loadMultipleFontFaces = async (
    family: string,
    configs: FontFaceConfig[],
    onRemoteLoaded?: () => void
): Promise<boolean> => {
    if (configs.some(isLocalFont)) {
        logger.error(`Unable to load multiple FontFace for the same family ${family}`);
        return false;
    }
    const fonts: LoadedFont['configs'] = [];
    configs.forEach(config => {
        const font = new FontFace(family, config.source, config.descriptors);
        // Handle remote load failures without forcing immediate download of unused subsets.
        font.loaded.then(onRemoteLoaded, error => logger.warn(`Failed to load remote font ${family}`, error));
        document.fonts.add(font);
        fonts.push({ ...config, font });
    });
    loadedFonts[family] = { configs: fonts };
    return true;
};

const loadFont = async (family: string, definition?: FontFaceDefinition): Promise<undefined | LoadedFont> => {
    if (family in loadedFonts) {
        // use PostScript name as family name to avoid font-weight conflict
        return loadedFonts[family];
    }

    const pending = pendingLoads.get(family);
    if (pending) return pending;

    const task = (async () => {
        let parsedDefinition: FontFaceDefinition;
        if (definition) {
            parsedDefinition = definition;
        } else {
            try {
                parsedDefinition = (await getAllFonts())[family];
            } catch (e) {
                const reason = e instanceof Error ? ' due to ' + e.message : '';
                throw new Error('Unable to load font definition of ' + family + reason, { cause: e });
            }
        }

        const onRemoteLoaded = () => {
            broadcastRemoteFontLoaded(family, parsedDefinition);
        };
        for (const config of parsedDefinition.configs) {
            const result = Array.isArray(config)
                ? await loadMultipleFontFaces(family, config, onRemoteLoaded)
                : await loadSingleFontFace(family, config, onRemoteLoaded);
            if (result) break;
        }

        const font = loadedFonts[family];
        if (font) {
            font.displayName = parsedDefinition.displayName;
            font.url = parsedDefinition.url;
            return font;
        }
        return undefined;
    })().finally(() => {
        pendingLoads.delete(family);
    });
    pendingLoads.set(family, task);
    return task;
};

const getFontCSS = async (family: string) => {
    const fonts = loadedFonts[family];
    if (!fonts) {
        throw new Error(`Font family ${family} is not loaded`);
    }
    // Embed only faces the browser actually loaded; unused Unicode-range shards stay 'unloaded' normally.
    const loadedConfigs = fonts.configs.filter(font => font.font.status === 'loaded');
    if (fonts.configs.some(font => font.font.status === 'loading' || font.font.status === 'error')) {
        logger.warn(`Font family ${family} is not loaded completely. Some FontFaceRules may be missing`);
    }
    const rules = await Promise.all(
        loadedConfigs.map(async font => {
            if (isLocalFont(font)) {
                return getCssFontFaceRule(family, font);
            }
            const url = getFontFaceUrl(font);
            const fontResp = await fetch(url);
            const fontDataUri = await readBlobAsDataURL(await fontResp.blob());
            return getCssFontFaceRule(family, { ...font, source: `url('${fontDataUri}')` });
        })
    );
    return rules.join('\n\n');
};

export default {
    getAllFonts,
    getLoadedFonts,
    loadFont,
    getFontCSS,
    onRemoteFontLoaded,
};
