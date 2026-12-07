import { writeTextFile, readTextFile, exists } from '@tauri-apps/plugin-fs';
import { join } from '@tauri-apps/api/path';
import {
    DEFAULT_FACET_VOCAB,
    EMPTY_FACET_VALUES,
    FACET_VALUES_FILE,
    FACET_VOCAB_FILE,
    type FacetValues,
    type FacetVocab,
} from './assetFacetsPure';

export * from './assetFacetsPure';

// ==================== IO ====================

export const loadFacetVocab = async (libraryPath: string): Promise<FacetVocab> => {
    try {
        if (!libraryPath) return DEFAULT_FACET_VOCAB;
        const fullPath = await join(libraryPath, FACET_VOCAB_FILE);
        if (!await exists(fullPath)) return DEFAULT_FACET_VOCAB;
        const parsed = JSON.parse(await readTextFile(fullPath)) as Partial<FacetVocab>;
        return {
            manufacturer: parsed.manufacturer?.length ? parsed.manufacturer : DEFAULT_FACET_VOCAB.manufacturer,
            batteryBrand: parsed.batteryBrand?.length ? parsed.batteryBrand : DEFAULT_FACET_VOCAB.batteryBrand,
            vehicleFamily: parsed.vehicleFamily?.length ? parsed.vehicleFamily : DEFAULT_FACET_VOCAB.vehicleFamily,
            admissionLevel: parsed.admissionLevel?.length ? parsed.admissionLevel : DEFAULT_FACET_VOCAB.admissionLevel,
        };
    } catch (e) {
        console.warn('Failed to load facet vocab', e);
        return DEFAULT_FACET_VOCAB;
    }
};

export const loadFacetValues = async (libraryPath: string): Promise<FacetValues> => {
    try {
        if (!libraryPath) return EMPTY_FACET_VALUES;
        const fullPath = await join(libraryPath, FACET_VALUES_FILE);
        if (!await exists(fullPath)) return EMPTY_FACET_VALUES;
        const parsed = JSON.parse(await readTextFile(fullPath)) as Partial<FacetValues>;
        return { groupLevel: parsed.groupLevel || {}, assetLevel: parsed.assetLevel || {} };
    } catch (e) {
        console.warn('Failed to load facet values', e);
        return EMPTY_FACET_VALUES;
    }
};

export const saveFacetVocab = async (libraryPath: string, vocab: FacetVocab): Promise<void> => {
    try {
        const fullPath = await join(libraryPath, FACET_VOCAB_FILE);
        await writeTextFile(fullPath, JSON.stringify(vocab, null, 2));
    } catch (e) {
        console.warn('Failed to save facet vocab', e);
    }
};

export const saveFacetValues = async (libraryPath: string, values: FacetValues): Promise<void> => {
    try {
        const fullPath = await join(libraryPath, FACET_VALUES_FILE);
        await writeTextFile(fullPath, JSON.stringify(values, null, 2));
    } catch (e) {
        console.warn('Failed to save facet values', e);
    }
};
