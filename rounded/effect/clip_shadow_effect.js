/**
 * @file Clips shadows for windows.
 *
 * Needed because of this issue:
 * https://gitlab.gnome.org/GNOME/gnome-shell/-/issues/4474
 */
import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import GObject from 'gi://GObject';
import Shell from 'gi://Shell';
import { readShader } from '../utils/file.js';

let [declarations, code] = await readShader(import.meta.url, 'shader/clip_shadow.frag');
code = code.replace(/cogl_tex_coord0_in/g, 'cogl_tex_coord_in[0]');
declarations = declarations.replace(/cogl_tex_coord0_in/g, 'cogl_tex_coord_in[0]');

/**
 * GNOME 48-50 still expose `Shell.GLSLEffect` (built on `build_pipeline()`).
 * GNOME 51 removed it in favor of `Clutter.ShaderEffect.get_static_snippet()`.
 */
const hasGLSLEffect = typeof Shell.GLSLEffect === 'function';

const ClipShadowEffectClass = hasGLSLEffect
    ? class extends Shell.GLSLEffect {
        vfunc_build_pipeline() {
            this.add_glsl_snippet(Cogl.SnippetHook.FRAGMENT, declarations, code, false);
        }
    }
    : class extends Clutter.ShaderEffect {
        vfunc_get_static_snippet() {
            const snippet = Cogl.Snippet.new(Cogl.SnippetHook.FRAGMENT, declarations, null);
            snippet.set_post(code);
            return snippet;
        }
    };

export const ClipShadowEffect = GObject.registerClass({}, ClipShadowEffectClass);
