/**
 * Loosely typed view of 'three/tsl'.
 *
 * Shader graphs chain swizzles and mixed vector/scalar operators that the static typings cannot
 * express, so node values are typed `any` here. Function NAMES are still checked: destructuring a
 * name that does not exist in the installed Three.js is a compile error.
 */
import * as tsl from 'three/tsl';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Node = any;

export const T = tsl as unknown as { readonly [K in keyof typeof tsl]: Node };
