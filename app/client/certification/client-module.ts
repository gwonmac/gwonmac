/**
 * Chooses the one WebAssembly module a launch serves, and owns the rule that
 * the choice is a chain and not a menu: official then template-save then
 * optional Enhancement, each stage taking the previous stage's output as its
 * input.
 *
 * A derived module is served only when its whole ancestry is certified against
 * the exact official hash in hand. Every refusal degrades by one step and
 * deletes the cache entries it may no longer serve, so a derivative can never
 * be handed to a client it was not derived from. The compatibility state
 * returned here is the state the rest of the app reports; nothing recomputes
 * it downstream.
 */
import {
  capabilityRecord,
  enhancementCapabilitiesRequested,
  NO_ENHANCEMENT_CAPABILITIES,
  ENHANCEMENT_TRANSFORM_ABI,
  type EnhancementCapabilities,
} from "../../shared/enhancement-contracts.js";
import type { RequiredFeatureStatus } from "../../shared/contracts.js";
import {
  buildFingerprint,
  type DerivedWasmCache,
  discardDerivedWasm,
  inspectDerivedWasmCache,
  prepareDerivedWasm,
  sha256File,
} from "../derived-wasm.js";
import {
  rewriteTemplateSaveWasm,
  TEMPLATE_SAVE_TRANSFORM_ABI,
  type KnownTemplateSaveBuild,
} from "./template-save-compat.js";
import {
  enhancementCandidates,
  enhancementOutputSha256,
  type KnownEnhancementBuild,
} from "./enhancement-builds.js";
import { transformEnhancementWasm } from "./enhancement-transform.js";
import { prepareCartographySpike } from "./cartography-spike-client.js";
import type { CartographySpikeBuild } from "./cartography-spike-verifier.js";
import {
  FRIEND_OBSERVER_TRANSFORM_ABI,
  isFriendObserverBuild,
  rewriteFriendObserverWasm,
  type FriendObserverBuild,
} from "./friend-observer-transform.js";
import { SEMANTIC_VERIFIER_ABI } from "./semantic-proof.js";
import {
  nativeDoubleClickOutputSha256,
  NATIVE_DOUBLE_CLICK_TRANSFORM_ABI,
  rewriteWithBuild,
  type NativeDoubleClickBuild,
} from "./native-double-click.js";
import {
  rewriteWithBuild as rewriteSoundDecodeRepair,
  soundDecodeRepairOutputSha256,
  SOUND_DECODE_REPAIR_TRANSFORM_ABI,
  type SoundDecodeRepairBuild,
} from "./sound-decode-repair.js";
import {
  rewriteWithBuild as rewriteKeyLabelRepair,
  keyLabelRepairOutputSha256,
  KEY_LABEL_REPAIR_TRANSFORM_ABI,
  type KeyLabelRepairBuild,
} from "./key-label-repair.js";
import {
  rewriteWithBuild as rewriteShaderScaleRepair,
  shaderScaleRepairOutputSha256,
  SHADER_SCALE_REPAIR_TRANSFORM_ABI,
  type ShaderScaleRepairBuild,
} from "./shader-scale-repair.js";

/**
 * The exact records matched while certifying the official client hash. The
 * preparation path consumes these records directly; it never looks either
 * build up again.
 */
export interface ClientCertification {
  readonly templateSaveBuild: KnownTemplateSaveBuild | null;
  readonly enhancementBuild: KnownEnhancementBuild | null;
}

export interface ClientModulePreparationFailure {
  readonly stage:
    | "template-save"
    | "enhancement"
    | "native-double-click"
    | "sound-decode-repair"
    | "key-label-repair"
    | "shader-scale-repair";
  readonly error: unknown;
}

export type CartographyPreparationMode =
  | { readonly status: "disabled" }
  | { readonly status: "active" }
  | { readonly status: "unavailable"; readonly error: unknown };

export type FriendObserverPreparationMode =
  | { readonly status: "disabled" }
  | { readonly status: "active" }
  | { readonly status: "unavailable"; readonly error: unknown };

export interface PreparedClientModule {
  readonly wasmPath: string;
  /** Authoritative output hash of the last certified stage, never re-derived from the cache. */
  readonly wasmSha256: string;
  readonly gameFileSaving: RequiredFeatureStatus;
  readonly enhancementBuild: KnownEnhancementBuild | null;
  readonly requestedCapabilities: EnhancementCapabilities;
  readonly effectiveCapabilities: EnhancementCapabilities;
  readonly failure: ClientModulePreparationFailure | null;
  /**
   * Whether the served module carries the client's own mouse double-click
   * flag. False means native double-click is unavailable, so this is the
   * renderer's switch and not merely a report.
   */
  readonly nativeDoubleClick: boolean;
  /** Whether the served module frees the MP3 decoder's seek index. */
  readonly soundDecodeRepair: boolean;
  /** Whether the served module labels letter and digit keys as themselves. */
  readonly keyLabelRepair: boolean;
  /** Whether the served module applies the result scale its shaders ask for. */
  readonly shaderScaleRepair: boolean;
  /** The single authority for Cartography preparation and its refusal reason. */
  readonly cartography: CartographyPreparationMode;
  readonly friendObserver: FriendObserverPreparationMode;
}

export interface PrepareClientModuleOptions {
  readonly officialWasmPath: string;
  readonly officialSha256: string;
  readonly certification: ClientCertification;
  readonly enhancementCapabilities: EnhancementCapabilities;
  readonly compatibilityCacheRoot: string;
  readonly enhancementCacheRoot: string;
  readonly friendObserver?: Readonly<{
    cacheRoot: string;
    verifyLocally: (options: {
      wasmPath: string;
      inputSha256: string;
    }) => Promise<FriendObserverBuild | null>;
  }>;
  /** Present only for a Tools-capable launch; Core never installs Maps hooks. */
  readonly cartographySpike?: Readonly<{
    cacheRoot: string;
    verifyLocally: (options: {
      wasmPath: string;
      inputSha256: string;
    }) => Promise<CartographySpikeBuild | null>;
  }>;
  readonly nativeDoubleClickCacheRoot: string;
  /** The repairs run for Core and Tools launches alike; they have no switch. */
  readonly soundDecodeRepair: Readonly<{
    cacheRoot: string;
    verifyLocally: (options: {
      wasmPath: string;
      inputSha256: string;
    }) => Promise<SoundDecodeRepairBuild | null>;
  }>;
  readonly keyLabelRepair: Readonly<{
    cacheRoot: string;
    verifyLocally: (options: {
      wasmPath: string;
      inputSha256: string;
    }) => Promise<KeyLabelRepairBuild | null>;
  }>;
  readonly shaderScaleRepair: Readonly<{
    cacheRoot: string;
    verifyLocally: (options: {
      wasmPath: string;
      inputSha256: string;
    }) => Promise<ShaderScaleRepairBuild | null>;
  }>;
}

function templateSaveCache(
  build: KnownTemplateSaveBuild,
  cacheRoot: string,
): DerivedWasmCache {
  return {
    inputSha256: build.sha256,
    cacheRoot,
    transformAbi: TEMPLATE_SAVE_TRANSFORM_ABI,
    buildFingerprint: buildFingerprint({ verifierAbi: SEMANTIC_VERIFIER_ABI, build }),
    expectedOutputSha256: build.outputSha256,
  };
}

function enhancementCache(
  build: KnownEnhancementBuild,
  capabilities: EnhancementCapabilities,
  cacheRoot: string,
): DerivedWasmCache {
  const expectedOutputSha256 = enhancementOutputSha256(build, capabilities);
  if (expectedOutputSha256 === null) {
    throw new Error("Enhancement capability profile has no certified output");
  }
  return {
    inputSha256: build.sha256,
    cacheRoot,
    transformAbi: ENHANCEMENT_TRANSFORM_ABI,
    // One cache root owns one derivative. Capabilities are the identity, not
    // their derived hooks: cursor-only and cursor+target use the same entry
    // points but must never share config or a manifest.
    buildFingerprint: buildFingerprint({
      verifierAbi: SEMANTIC_VERIFIER_ABI,
      build,
      // One order for every caller: the fingerprint reads the keys as they come.
      capabilities: capabilityRecord((field) => capabilities[field]),
    }),
    expectedOutputSha256,
  };
}

export async function inspectEnhancementCache(
  build: KnownEnhancementBuild,
  capabilities: EnhancementCapabilities,
  cacheRoot: string,
): Promise<"valid" | "missing-or-invalid"> {
  return inspectDerivedWasmCache(
    enhancementCache(build, capabilities, cacheRoot),
  );
}

async function discardEnhancementCache(
  cacheRoot: string,
): Promise<ClientModulePreparationFailure | null> {
  try {
    await discardDerivedWasm(cacheRoot);
    return null;
  } catch (error) {
    return { stage: "enhancement", error };
  }
}

/**
 * The last stage, applied to whatever the chain above settled on.
 *
 * It is deliberately not part of the certification *state*: a module it cannot
 * derive is served exactly as the previous stage produced it. The official
 * client remains playable, but no synthetic input path is substituted.
 */
async function withNativeDoubleClick(
  prepared: PreparedClientModule,
  cacheRoot: string,
  verifyLocally: (options: {
    wasmPath: string;
    inputSha256: string;
  }) => Promise<NativeDoubleClickBuild | null>,
): Promise<PreparedClientModule> {
  try {
    const inputSha256 = await sha256File(prepared.wasmPath);
    if (inputSha256 !== prepared.wasmSha256) {
      throw new Error("prepared client cache no longer matches its certified hash");
    }
    const build = await verifyLocally({
      wasmPath: prepared.wasmPath,
      inputSha256,
    });
    const expectedOutputSha256 = build
      ? nativeDoubleClickOutputSha256(build, inputSha256)
      : null;
    if (!build || expectedOutputSha256 === null) {
      await discardDerivedWasm(cacheRoot).catch(() => undefined);
      return prepared;
    }
    return {
      ...prepared,
      wasmPath: await prepareDerivedWasm(
        prepared.wasmPath,
        {
          inputSha256,
          cacheRoot,
          transformAbi: NATIVE_DOUBLE_CLICK_TRANSFORM_ABI,
          buildFingerprint: buildFingerprint(build),
          expectedOutputSha256,
        },
        (base) => rewriteWithBuild(base, build),
      ),
      wasmSha256: expectedOutputSha256,
      nativeDoubleClick: true,
    };
  } catch (error) {
    return {
      ...prepared,
      failure: prepared.failure ?? { stage: "native-double-click", error },
    };
  }
}

/**
 * The sound decode repair, applied after native double-click. Like it, the
 * repair is not certification state: a module it cannot prove is served as
 * the previous stage produced it, and the client keeps its leak.
 */
async function withSoundDecodeRepair(
  prepared: PreparedClientModule,
  options: PrepareClientModuleOptions["soundDecodeRepair"],
): Promise<PreparedClientModule> {
  try {
    const inputSha256 = await sha256File(prepared.wasmPath);
    if (inputSha256 !== prepared.wasmSha256) {
      throw new Error("prepared client cache no longer matches its certified hash");
    }
    const build = await options.verifyLocally({ wasmPath: prepared.wasmPath, inputSha256 });
    const expectedOutputSha256 = build ? soundDecodeRepairOutputSha256(build, inputSha256) : null;
    if (!build || expectedOutputSha256 === null) {
      await discardDerivedWasm(options.cacheRoot).catch(() => undefined);
      return prepared;
    }
    return {
      ...prepared,
      wasmPath: await prepareDerivedWasm(
        prepared.wasmPath,
        {
          inputSha256,
          cacheRoot: options.cacheRoot,
          transformAbi: SOUND_DECODE_REPAIR_TRANSFORM_ABI,
          buildFingerprint: buildFingerprint(build),
          expectedOutputSha256,
        },
        (base) => rewriteSoundDecodeRepair(base, build),
      ),
      wasmSha256: expectedOutputSha256,
      soundDecodeRepair: true,
    };
  } catch (error) {
    return {
      ...prepared,
      failure: prepared.failure ?? { stage: "sound-decode-repair", error },
    };
  }
}

/** The key label repair, refused like the sound decode repair. */
async function withKeyLabelRepair(
  prepared: PreparedClientModule,
  options: PrepareClientModuleOptions["keyLabelRepair"],
): Promise<PreparedClientModule> {
  try {
    const inputSha256 = await sha256File(prepared.wasmPath);
    if (inputSha256 !== prepared.wasmSha256) {
      throw new Error("prepared client cache no longer matches its certified hash");
    }
    const build = await options.verifyLocally({ wasmPath: prepared.wasmPath, inputSha256 });
    const expectedOutputSha256 = build ? keyLabelRepairOutputSha256(build, inputSha256) : null;
    if (!build || expectedOutputSha256 === null) {
      await discardDerivedWasm(options.cacheRoot).catch(() => undefined);
      return prepared;
    }
    return {
      ...prepared,
      wasmPath: await prepareDerivedWasm(
        prepared.wasmPath,
        {
          inputSha256,
          cacheRoot: options.cacheRoot,
          transformAbi: KEY_LABEL_REPAIR_TRANSFORM_ABI,
          buildFingerprint: buildFingerprint(build),
          expectedOutputSha256,
        },
        (base) => rewriteKeyLabelRepair(base, build),
      ),
      wasmSha256: expectedOutputSha256,
      keyLabelRepair: true,
    };
  } catch (error) {
    return {
      ...prepared,
      failure: prepared.failure ?? { stage: "key-label-repair", error },
    };
  }
}

/** The shader scale repair, applied last and refused like the sound decode repair. */
async function withShaderScaleRepair(
  prepared: PreparedClientModule,
  options: PrepareClientModuleOptions["shaderScaleRepair"],
): Promise<PreparedClientModule> {
  try {
    const inputSha256 = await sha256File(prepared.wasmPath);
    if (inputSha256 !== prepared.wasmSha256) {
      throw new Error("prepared client cache no longer matches its certified hash");
    }
    const build = await options.verifyLocally({ wasmPath: prepared.wasmPath, inputSha256 });
    const expectedOutputSha256 = build ? shaderScaleRepairOutputSha256(build, inputSha256) : null;
    if (!build || expectedOutputSha256 === null) {
      await discardDerivedWasm(options.cacheRoot).catch(() => undefined);
      return prepared;
    }
    return {
      ...prepared,
      wasmPath: await prepareDerivedWasm(
        prepared.wasmPath,
        {
          inputSha256,
          cacheRoot: options.cacheRoot,
          transformAbi: SHADER_SCALE_REPAIR_TRANSFORM_ABI,
          buildFingerprint: buildFingerprint(build),
          expectedOutputSha256,
        },
        (base) => rewriteShaderScaleRepair(base, build),
      ),
      wasmSha256: expectedOutputSha256,
      shaderScaleRepair: true,
    };
  } catch (error) {
    return {
      ...prepared,
      failure: prepared.failure ?? { stage: "shader-scale-repair", error },
    };
  }
}

async function withFriendObserver(
  prepared: PreparedClientModule,
  options: PrepareClientModuleOptions["friendObserver"],
): Promise<PreparedClientModule> {
  if (!options) return prepared;
  if (!prepared.effectiveCapabilities.travelAction) {
    await discardDerivedWasm(options.cacheRoot).catch(() => undefined);
    return prepared;
  }
  try {
    const inputSha256 = await sha256File(prepared.wasmPath);
    if (inputSha256 !== prepared.wasmSha256) {
      throw new Error("friend observer predecessor no longer matches its certified hash");
    }
    const build = await options.verifyLocally({ wasmPath: prepared.wasmPath, inputSha256 });
    if (!isFriendObserverBuild(build, inputSha256)) {
      await discardDerivedWasm(options.cacheRoot).catch(() => undefined);
      throw new Error("friend observer semantic proof is unavailable");
    }
    const wasmPath = await prepareDerivedWasm(prepared.wasmPath, {
      inputSha256,
      cacheRoot: options.cacheRoot,
      transformAbi: FRIEND_OBSERVER_TRANSFORM_ABI,
      buildFingerprint: buildFingerprint(build),
      expectedOutputSha256: build.outputSha256,
    }, (input) => rewriteFriendObserverWasm(input, build.certificate));
    return {
      ...prepared,
      wasmPath,
      wasmSha256: build.outputSha256,
      friendObserver: { status: "active" },
    };
  } catch (error) {
    return { ...prepared, friendObserver: { status: "unavailable", error } };
  }
}

export async function prepareClientModule(
  options: PrepareClientModuleOptions,
  verifyNativeDoubleClick: (options: {
    wasmPath: string;
    inputSha256: string;
  }) => Promise<NativeDoubleClickBuild | null> = async () => null,
): Promise<PreparedClientModule> {
  const certified = await prepareCertifiedChain(options);
  const friendsPrepared = await withFriendObserver(certified, options.friendObserver);
  const cartography = options.cartographySpike
      ? await prepareCartographySpike(
        friendsPrepared.wasmPath,
        friendsPrepared.wasmSha256,
        options.cartographySpike.cacheRoot,
        options.cartographySpike.verifyLocally,
      )
    : null;
  let cartographyPrepared: PreparedClientModule = friendsPrepared;
  if (cartography?.status === "active") {
    cartographyPrepared = {
      ...friendsPrepared,
      wasmPath: cartography.wasmPath,
      wasmSha256: cartography.wasmSha256,
      cartography: { status: "active" },
    };
  } else if (cartography?.status === "unavailable") {
    cartographyPrepared = {
      ...friendsPrepared,
      cartography: { status: "unavailable", error: cartography.error },
    };
  }
  const doubleClicked = await withNativeDoubleClick(
    cartographyPrepared,
    options.nativeDoubleClickCacheRoot,
    verifyNativeDoubleClick,
  );
  const soundRepaired = await withSoundDecodeRepair(doubleClicked, options.soundDecodeRepair);
  const labelRepaired = await withKeyLabelRepair(soundRepaired, options.keyLabelRepair);
  return withShaderScaleRepair(labelRepaired, options.shaderScaleRepair);
}

/**
 * Select and prepare the one client module this launch serves.
 *
 * The product chain is fixed: official -> template-save -> optional
 * Enhancement. Optional friend observation and certified Cartography follow in
 * `prepareClientModule`. Unknown and disabled stages delete caches they
 * cannot use. A transform failure is graceful and leaves the last good cache
 * intact, but never serves it for a different input.
 */
async function prepareCertifiedChain(
  options: PrepareClientModuleOptions,
): Promise<PreparedClientModule> {
  const {
    officialWasmPath,
    officialSha256,
    certification,
    enhancementCapabilities,
    compatibilityCacheRoot,
    enhancementCacheRoot,
  } = options;

  const requestedCapabilities = enhancementCapabilities;
  const templateSaveBuild = certification.templateSaveBuild;
  let enhancementInputPath = officialWasmPath;
  let enhancementInputSha256 = officialSha256;
  let gameFileSaving: PreparedClientModule["gameFileSaving"] = {
    status: "unavailable",
    reason: "game-update",
  };
  let fileFailure: PreparedClientModule["failure"] = null;
  if (templateSaveBuild === null) {
    await discardDerivedWasm(compatibilityCacheRoot).catch(() => undefined);
  } else if (templateSaveBuild.sha256 !== officialSha256) {
    await discardDerivedWasm(compatibilityCacheRoot).catch(() => undefined);
    fileFailure = {
      stage: "template-save",
      error: new Error("template-save certification does not match client hash"),
    };
    gameFileSaving = { status: "unavailable", reason: "preparation-failed" };
  } else {
    try {
      enhancementInputPath = await prepareDerivedWasm(
        officialWasmPath,
        templateSaveCache(templateSaveBuild, compatibilityCacheRoot),
        (base) => rewriteTemplateSaveWasm(base, templateSaveBuild),
      );
      enhancementInputSha256 = templateSaveBuild.outputSha256;
      gameFileSaving = { status: "available" };
    } catch (error) {
      fileFailure = { stage: "template-save", error };
      gameFileSaving = { status: "unavailable", reason: "preparation-failed" };
    }
  }

  const enhancementBuild = certification.enhancementBuild;
  if (enhancementBuild === null) {
    const cleanupFailure = await discardEnhancementCache(enhancementCacheRoot);
    return {
      wasmPath: enhancementInputPath,
      wasmSha256: enhancementInputSha256,
      gameFileSaving,
      enhancementBuild: null,
      requestedCapabilities,
      effectiveCapabilities: NO_ENHANCEMENT_CAPABILITIES,
      cartography: { status: "disabled" },
      friendObserver: { status: "disabled" },
      nativeDoubleClick: false,
      soundDecodeRepair: false,
      keyLabelRepair: false,
      shaderScaleRepair: false,
      failure: fileFailure ?? cleanupFailure,
    };
  }

  if (enhancementBuild.sha256 !== enhancementInputSha256) {
    await discardDerivedWasm(enhancementCacheRoot).catch(() => undefined);
    return {
      wasmPath: enhancementInputPath,
      wasmSha256: enhancementInputSha256,
      gameFileSaving,
      enhancementBuild: null,
      requestedCapabilities,
      effectiveCapabilities: NO_ENHANCEMENT_CAPABILITIES,
      cartography: { status: "disabled" },
      friendObserver: { status: "disabled" },
      nativeDoubleClick: false,
      soundDecodeRepair: false,
      keyLabelRepair: false,
      shaderScaleRepair: false,
      failure: {
        stage: "enhancement",
        error: new Error("Enhancement certification does not match template-save output"),
      },
    };
  }

  if (!enhancementCapabilitiesRequested(enhancementCapabilities)) {
    return {
      wasmPath: enhancementInputPath,
      wasmSha256: enhancementInputSha256,
      gameFileSaving,
      enhancementBuild: null,
      requestedCapabilities,
      effectiveCapabilities: NO_ENHANCEMENT_CAPABILITIES,
      cartography: { status: "disabled" },
      friendObserver: { status: "disabled" },
      nativeDoubleClick: false,
      soundDecodeRepair: false,
      keyLabelRepair: false,
      shaderScaleRepair: false,
      failure: await discardEnhancementCache(enhancementCacheRoot),
    };
  }

  let firstFailure: unknown = null;
  for (const candidate of enhancementCandidates(
    enhancementBuild,
    enhancementCapabilities,
  )) {
    try {
      const cache = enhancementCache(enhancementBuild, candidate, enhancementCacheRoot);
      return {
        wasmPath: await prepareDerivedWasm(
          enhancementInputPath,
          cache,
          (base) => transformEnhancementWasm(base, enhancementBuild, candidate),
        ),
        wasmSha256: cache.expectedOutputSha256,
        gameFileSaving,
        enhancementBuild,
        requestedCapabilities,
        effectiveCapabilities: candidate,
        cartography: { status: "disabled" },
        friendObserver: { status: "disabled" },
        nativeDoubleClick: false,
        soundDecodeRepair: false,
        keyLabelRepair: false,
        shaderScaleRepair: false,
        failure: firstFailure === null
          ? fileFailure
          : { stage: "enhancement", error: firstFailure },
      };
    } catch (error) {
      firstFailure ??= error;
    }
  }
  return {
    wasmPath: enhancementInputPath,
    wasmSha256: enhancementInputSha256,
    gameFileSaving,
    enhancementBuild,
    requestedCapabilities,
    effectiveCapabilities: NO_ENHANCEMENT_CAPABILITIES,
    cartography: { status: "disabled" },
    friendObserver: { status: "disabled" },
    nativeDoubleClick: false,
    soundDecodeRepair: false,
    keyLabelRepair: false,
    shaderScaleRepair: false,
    failure: firstFailure === null
      ? null
      : { stage: "enhancement", error: firstFailure },
  };
}
