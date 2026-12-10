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

export const createFontService = () => {
    // store
    const loadedFonts: Record<string, LoadedFont> = {};
    // Deduplicates concurrent first-time loadFont() calls while getAllFonts() is still pending,
    // preventing duplicate FontFace registrations in document.fonts.
    const pendingLoads = new Map<string, Promise<undefined | LoadedFont>>();
    const getLoadedFonts = () => loadedFonts;

    const getAllFonts = createCachedPromise(() =>
        fetch('/fonts/config.json').then(res => res.json() as Promise<Record<string, FontFaceDefinition>>)
    );

    const loadFontFaces = async (
        family: string,
        configOrConfigs: FontFaceConfig | FontFaceConfig[],
        onRemoteLoaded?: () => void
    ): Promise<boolean> => {
        const configs = Array.isArray(configOrConfigs) ? configOrConfigs : [configOrConfigs];
        if (configs.length === 0) {
            return false;
        }
        if (configs.length > 1 && configs.some(isLocalFont)) {
            logger.error(`Unable to load multiple FontFace for the same family ${family}`);
            return false;
        }

        try {
            const fonts: LoadedFont['configs'] = [];
            for (const config of configs) {
                const font = new FontFace(family, config.source, config.descriptors);
                if (isLocalFont(config)) {
                    await font.load();
                }
                fonts.push({ ...config, font });
            }
            for (const item of fonts) {
                if (!isLocalFont(item)) {
                    // Remote faces download lazily on demand; handle rejections to avoid unhandled promise errors.
                    item.font.loaded.then(onRemoteLoaded, error =>
                        logger.warn(`Failed to load remote font ${family}`, error)
                    );
                }
                document.fonts.add(item.font);
            }
            loadedFonts[family] = { configs: fonts };
            return true;
        } catch (e) {
            const sources = configs.map(config => config.source).join(', ');
            logger.warn(`Failed to load font ${family} with source ${sources}`, e);
            return false;
        }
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
                if (await loadFontFaces(family, config, onRemoteLoaded)) break;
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

    return {
        getAllFonts,
        getLoadedFonts,
        loadFont,
        getFontCSS,
        onRemoteFontLoaded,
    };
};

export default createFontService();
