import type { BuiltSign } from "./builder"
import data from "./include-words.json"

/**
 * Word signs taken from INCLUDE, the Indian Lexicon Sign Language Dataset (AI4Bharat: A. Sridhar,
 * R. G. Ganesan, P. Kumar, M. Khapra, "INCLUDE: A Large Scale Dataset for Indian Sign Language
 * Recognition", ACM Multimedia 2020; zenodo.org/records/4010759), licensed CC BY 4.0. Its videos
 * are of deaf students from St. Louis School for the Deaf, Adyar, Chennai.
 *
 * Each sign was tracked from one recording with MediaPipe and turned into the avatar's poses by
 * tools/isl-words (extract_landmarks.py, then build_words.py): include-words.json is generated, so
 * don't edit it by hand. Every word was checked by eye against its video, not yet by an ISL signer.
 */
export const INCLUDE_WORDS = data as unknown as Record<string, BuiltSign>
