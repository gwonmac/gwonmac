//! The cursor observer and the sole writer of the cursor region. It reads the
//! game's active cursor art, its texture handle chain, and its colour buffer,
//! and republishes a 32x32 RGBA bitmap when the identity it derives changes.
//!
//! The invariant is the crate's: every step of the handle chase goes through
//! `memory.rs`, so a cursor the game has not committed, a texture that is not
//! 32x32, or a chain that no longer resolves ends the read at `None` instead of
//! loading past the heap. Outside its own statics, the only address this file
//! writes is `POINTER`, the host region `companion_init` validated.
//!
//! The game has one cursor, and only the element under the mouse should set it.
//! One of the game's setters does not check that: when loot lands in a visible
//! bag slot, the slot's grab hand becomes the cursor while the mouse is over
//! the ground, and stays until the hovered thing changes its type. `misplaced`
//! finds that state, and the file then publishes the default arrow, which it
//! remembers from the last time the game showed it. Nothing in the game changes.
//!
//! `publish` and `tick` write through `POINTER`, so each requires an
//! `initialize` from a `FEATURE_NATIVE_CURSOR` init; every one of their call
//! sites sits behind that flag, and `initialize` itself writes only the region
//! it is handed. `event_count` and `mark_dirty` reach the statics below and
//! nothing else, so they carry no precondition and are reachable without the
//! flag.

use core::ptr::{addr_of_mut, write_volatile};

use crate::abi::*;
use crate::memory::*;
use crate::sequence_lock;

static mut POINTER: u32 = 0;
static mut SEQUENCE: u32 = 0;
static mut GENERATION: u32 = 0;
static mut PUBLISHED: Published = Published::EMPTY;
static mut DIRTY: bool = true;
static mut EVENT_COUNT: u32 = 0;
static mut MISPLACED: bool = false;
static mut ARROW: Option<Arrow> = None;
static mut ARROW_PIXELS: [u32; CURSOR_WORDS as usize] = [0; CURSOR_WORDS as usize];

/// The default arrow as the game last uploaded it; its pixels are `ARROW_PIXELS`.
#[derive(Clone, Copy, PartialEq)]
struct Arrow {
    hash: u32,
    hotspot_x: u32,
    hotspot_y: u32,
}

#[derive(Clone, Copy)]
struct State {
    hash: u32,
    hotspot_x: u32,
    hotspot_y: u32,
    hidden: bool,
    source: u32,
}

// The active art pointer is not stable across cursor changes, so the pixel
// hash is the only usable published identity.
#[derive(Clone, Copy, PartialEq)]
struct Published {
    flags: u32,
    hash: u32,
    hotspot_x: u32,
    hotspot_y: u32,
}

impl Published {
    const EMPTY: Self = Self {
        flags: 0,
        hash: 0,
        hotspot_x: 0,
        hotspot_y: 0,
    };
}

// FNV-1a over the source BGRA words, so an unchanged cursor costs one pass and
// no conversion. None means unreadable or never committed by the game.
unsafe fn hash_pixels(source: u32) -> Option<u32> {
    let mut hash: u32 = 0x811c_9dc5;
    let mut committed: u32 = 0;
    for index in 0..CURSOR_WORDS {
        let word = unsafe { read_u32(indexed(source, index, 4)?)? };
        hash = (hash ^ word).wrapping_mul(0x0100_0193);
        committed |= word;
    }
    (committed != 0).then_some(hash)
}

unsafe fn hidden(layout: Layout) -> bool {
    unsafe { read_i32(layout.cursor_show_count) }.is_some_and(|count| count < 0)
}

// The readback that fills the colour buffer uses a hard-coded pitch, so a
// source texture that is not 32x32 would have misfilled it.
unsafe fn read(layout: Layout) -> Option<State> {
    let art = unsafe { pointer(layout.cursor_active_art, 24)? };
    let handle = unsafe { pointer(offset(art, layout.cursor_art_texture)?, 12)? };
    if unsafe { read_u32(offset(handle, layout.cursor_handle_key)?)? } != CURSOR_TEXTURE_KEY {
        return None;
    }
    let view = unsafe { pointer(offset(handle, layout.cursor_handle_object)?, 12)? };
    let texture = unsafe { pointer(offset(view, layout.cursor_view_texture)?, 0x68)? };
    if unsafe { read_u32(offset(texture, layout.cursor_texture_type)?)? } != CURSOR_TEXTURE_TYPE
        || unsafe { read_u32(offset(texture, layout.cursor_texture_width)?)? } != CURSOR_EDGE
        || unsafe { read_u32(offset(texture, layout.cursor_texture_height)?)? } != CURSOR_EDGE
    {
        return None;
    }

    let hotspot = offset(art, layout.cursor_art_hotspot)?;
    let hotspot_x = unsafe { read_u32(hotspot)? };
    let hotspot_y = unsafe { read_u32(offset(hotspot, 4)?)? };
    if hotspot_x >= CURSOR_EDGE || hotspot_y >= CURSOR_EDGE {
        return None;
    }

    let source = layout.cursor_color_buffer;
    if !contains(source, CURSOR_PIXEL_BYTES) {
        return None;
    }
    let hash = unsafe { hash_pixels(source)? };
    Some(State {
        hash,
        hotspot_x,
        hotspot_y,
        hidden: unsafe { hidden(layout) },
        source,
    })
}

/// Whether the colour buffer holds the active art's pixels.
unsafe fn uploaded(layout: Layout) -> bool {
    unsafe { read_u32(layout.cursor_active_art) }
        .and_then(|art| offset(art, layout.cursor_art_pending))
        .and_then(|address| unsafe { read_u32(address) })
        == Some(0)
}

/// Whether an element that is not under the mouse holds the cursor while the
/// hovered element has none of its own, so the game would show the arrow. A
/// held button answers no: the game then keeps the hovered element fixed, and a
/// dragged item may rightly take its cursor from another element.
unsafe fn misplaced(layout: Layout) -> Option<bool> {
    if layout.cursor_owner == 0 {
        return None;
    }
    let owner = unsafe { read_u32(layout.cursor_owner)? };
    let hovered = unsafe { read_u32(layout.cursor_hovered)? };
    if owner == 0 || hovered == 0 || unsafe { read_u32(layout.cursor_buttons)? } != 0 {
        return Some(false);
    }
    let slot = offset(hovered, layout.cursor_element_slot)?;
    Some(
        owner != slot
            && unsafe { read_u32(slot)? } == 0
            && unsafe { read_u32(layout.cursor_active_art)? } != layout.cursor_default_art,
    )
}

/// Keep the arrow's pixels while the game itself shows it.
unsafe fn remember_arrow(layout: Layout, state: &State) {
    let arrow = Arrow {
        hash: state.hash,
        hotspot_x: state.hotspot_x,
        hotspot_y: state.hotspot_y,
    };
    if layout.cursor_owner == 0
        || unsafe { ARROW } == Some(arrow)
        || unsafe { read_u32(layout.cursor_active_art) } != Some(layout.cursor_default_art)
        || !unsafe { uploaded(layout) }
    {
        return;
    }
    let pixels = addr_of_mut!(ARROW_PIXELS) as *mut u32;
    for index in 0..CURSOR_WORDS {
        let word = indexed(state.source, index, 4)
            .and_then(|address| unsafe { read_u32(address) })
            .unwrap_or(0);
        // SAFETY: `index` stays below `CURSOR_WORDS`, the array's length.
        unsafe { write_volatile(pixels.add(index as usize), word) };
    }
    unsafe { ARROW = Some(arrow) };
}

unsafe fn collect(layout: Layout) -> Result<State, u32> {
    if unsafe { read_u32(layout.cursor_software_model) } != Some(0) {
        return Err(FLAG_CURSOR_UNSUPPORTED);
    }
    if let (true, Some(arrow)) = unsafe { (MISPLACED, ARROW) } {
        return Ok(State {
            hash: arrow.hash,
            hotspot_x: arrow.hotspot_x,
            hotspot_y: arrow.hotspot_y,
            hidden: unsafe { hidden(layout) },
            source: addr_of_mut!(ARROW_PIXELS) as u32,
        });
    }
    let state = unsafe { read(layout) }.ok_or(0u32)?;
    unsafe { remember_arrow(layout, &state) };
    Ok(state)
}

// `source` is None for a header-only update: it clears CURSOR_VALID without
// disturbing the last good pixels.
unsafe fn publish(published: Published, source: Option<u32>) {
    // SAFETY: `POINTER` holds the region `companion_init` accepted through
    // `valid_region` for `FEATURE_NATIVE_CURSOR` — non-null, four-byte-aligned,
    // and exactly `CURSOR_BYTES` inside linear memory, which cannot shrink. The
    // indexed pixel writes stay inside it because `CURSOR_WORDS` is the length
    // `CursorSnapshot::pixels` declares.
    let cursor = unsafe { POINTER as *mut CursorSnapshot };
    unsafe {
        SEQUENCE = sequence_lock::write(addr_of_mut!((*cursor).header), SEQUENCE, CURSOR_MAGIC, CURSOR_ABI_AND_SIZE, || {
            write_volatile(&mut (*cursor).flags, published.flags);
            let Some(source) = source else { return };
            GENERATION = GENERATION.wrapping_add(1);
            write_volatile(&mut (*cursor).generation, GENERATION);
            write_volatile(&mut (*cursor).width, CURSOR_EDGE);
            write_volatile(&mut (*cursor).height, CURSOR_EDGE);
            write_volatile(&mut (*cursor).hotspot_x, published.hotspot_x);
            write_volatile(&mut (*cursor).hotspot_y, published.hotspot_y);
            write_volatile(&mut (*cursor).pixel_hash, published.hash);
            for index in 0..CURSOR_WORDS {
                let word = indexed(source, index, 4)
                    .and_then(|address| read_u32(address))
                    .unwrap_or(0);
                // BGRA -> RGBA: keep alpha and green, swap red and blue.
                let rgba = (word & 0xff00_ff00) | ((word >> 16) & 0xff) | ((word & 0xff) << 16);
                write_volatile(&mut (*cursor).pixels[index as usize], rgba);
            }
        });
        PUBLISHED = published;
    }
}

pub(crate) unsafe fn tick(layout: Layout) {
    // The owner and the hovered element can change without a cursor event. The
    // arrow stays until the buffer holds the next cursor, so the misplaced one
    // does not flash up in between.
    let misplaced =
        unsafe { ARROW }.is_some() && unsafe { misplaced(layout) }.unwrap_or(false);
    if misplaced != unsafe { MISPLACED } && (misplaced || unsafe { uploaded(layout) }) {
        unsafe {
            MISPLACED = misplaced;
            DIRTY = true;
        }
    }
    if !unsafe { DIRTY } {
        let last = unsafe { PUBLISHED };
        if last.flags & FLAG_CURSOR_VALID == 0 {
            return;
        }
        if let Some(count) = unsafe { read_i32(layout.cursor_show_count) } {
            let flags = FLAG_CURSOR_VALID | if count < 0 { FLAG_CURSOR_HIDDEN } else { 0 };
            if flags != last.flags {
                unsafe { publish(Published { flags, ..last }, None) };
            }
        }
        return;
    }
    unsafe { DIRTY = false };
    let last = unsafe { PUBLISHED };
    match unsafe { collect(layout) } {
        Ok(state) => {
            let published = Published {
                flags: FLAG_CURSOR_VALID | if state.hidden { FLAG_CURSOR_HIDDEN } else { 0 },
                hash: state.hash,
                hotspot_x: state.hotspot_x,
                hotspot_y: state.hotspot_y,
            };
            if published != last {
                // Show/hide moves the flags alone, and the region already holds
                // the bitmap `published.hash` names, so skip the 4 KB rewrite.
                let bitmap = last.flags & FLAG_CURSOR_VALID == 0
                    || published.hash != last.hash
                    || published.hotspot_x != last.hotspot_x
                    || published.hotspot_y != last.hotspot_y;
                unsafe { publish(published, bitmap.then_some(state.source)) };
            }
        }
        Err(flags) => {
            if flags != last.flags {
                unsafe { publish(Published { flags, ..last }, None) };
            }
        }
    }
}

pub(crate) unsafe fn initialize(pointer: u32) {
    unsafe {
        POINTER = pointer;
        SEQUENCE = 0;
        GENERATION = 0;
        PUBLISHED = Published::EMPTY;
        DIRTY = true;
        EVENT_COUNT = 0;
        MISPLACED = false;
        ARROW = None;
    }
    // SAFETY: `pointer` is the caller's validated `CURSOR_BYTES` region, and
    // the header, the six reserved words, and `CURSOR_WORDS` pixels are the
    // whole of `CursorSnapshot`. Zeroing it before the first publish is what
    // keeps a reader from decoding whatever the game's allocator left behind.
    let cursor = pointer as *mut CursorSnapshot;
    unsafe {
        write_volatile(&mut (*cursor).generation, 0);
        write_volatile(&mut (*cursor).width, 0);
        write_volatile(&mut (*cursor).height, 0);
        write_volatile(&mut (*cursor).hotspot_x, 0);
        write_volatile(&mut (*cursor).hotspot_y, 0);
        write_volatile(&mut (*cursor).pixel_hash, 0);
    }
    for index in 0..6 {
        unsafe { write_volatile(&mut (*cursor).reserved[index], 0) };
    }
    for index in 0..CURSOR_WORDS {
        unsafe { write_volatile(&mut (*cursor).pixels[index as usize], 0) };
    }
    unsafe { publish(Published::EMPTY, None) };
}

pub(crate) unsafe fn mark_dirty() {
    unsafe {
        EVENT_COUNT = EVENT_COUNT.saturating_add(1);
        DIRTY = true;
    }
}

pub(crate) unsafe fn event_count() -> u32 {
    unsafe { EVENT_COUNT }
}
