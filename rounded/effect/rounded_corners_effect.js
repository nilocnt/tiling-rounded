/** @file Binds the actual corner rounding shader to the windows. */
import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import GObject from 'gi://GObject';
import Shell from 'gi://Shell';
import { readShader } from '../utils/file.js';
import { getPref } from '../utils/settings.js';

let [declarations, code] = await readShader(import.meta.url, 'shader/rounded_corners.frag');
code = code.replace(/cogl_tex_coord0_in/g, 'cogl_tex_coord_in[0]');
declarations = declarations.replace(/cogl_tex_coord0_in/g, 'cogl_tex_coord_in[0]');

/**
 * GNOME 48-50 still expose `Shell.GLSLEffect` (uniforms are set by location).
 * GNOME 51 removed it in favor of `Clutter.ShaderEffect` (uniforms are set by name).
 */
const hasGLSLEffect = typeof Shell.GLSLEffect === 'function';

const UNIFORMS = [
    'bounds',
    'clipRadius',
    'borderWidth',
    'borderColor',
    'borderedAreaBounds',
    'borderedAreaClipRadius',
    'pixelStep',
    'exponent',
];

/**
 * Update uniforms of the shader.
 * For more information, see the comments in the shader file.
 *
 * @param config - Rounded corners configuration
 * @param windowBounds - Bounds of the window without padding
 */
function applyUniforms(config, windowBounds) {
    const borderWidth = getPref('border-width');
    const borderColor = config.borderColor;
    const outerRadius = config.borderRadius;
    const { padding, smoothing } = config;

    const bounds = [
        windowBounds.x1 + padding.left,
        windowBounds.y1 + padding.top,
        windowBounds.x2 - padding.right,
        windowBounds.y2 - padding.bottom,
    ];

    const borderedAreaBounds = [
        bounds[0] + borderWidth,
        bounds[1] + borderWidth,
        bounds[2] - borderWidth,
        bounds[3] - borderWidth,
    ];

    let borderedAreaRadius = outerRadius - borderWidth;
    if (borderedAreaRadius < 0.001)
        borderedAreaRadius = 0.0;

    const pixelStep = [
        1 / this.actor.get_width(),
        1 / this.actor.get_height(),
    ];

    // This is needed for squircle corners
    let exponent = smoothing * 10 + 2;
    let radius = outerRadius * 0.5 * exponent;
    const maxRadius = Math.min(bounds[2] - bounds[0], bounds[3] - bounds[1]);
    if (radius > maxRadius) {
        exponent *= maxRadius / radius;
        radius = maxRadius;
    }
    borderedAreaRadius *= radius / outerRadius;

    this._setUniform('bounds', 4, bounds);
    this._setUniform('clipRadius', 1, [radius]);
    this._setUniform('borderWidth', 1, [borderWidth]);
    this._setUniform('borderColor', 4, borderColor);
    this._setUniform('borderedAreaBounds', 4, borderedAreaBounds);
    this._setUniform('borderedAreaClipRadius', 1, [borderedAreaRadius]);
    this._setUniform('pixelStep', 2, pixelStep);
    this._setUniform('exponent', 1, [exponent]);
    this.queue_repaint();
}

const RoundedCornersEffectClass = hasGLSLEffect
    ? class extends Shell.GLSLEffect {
        constructor() {
            super();

            // Uniform locations are expensive to look up, so cache them once.
            this._uniformLocations = {};
            for (const name of UNIFORMS)
                this._uniformLocations[name] = this.get_uniform_location(name);
        }

        vfunc_build_pipeline() {
            this.add_glsl_snippet(Cogl.SnippetHook.FRAGMENT, declarations, code, false);
        }

        _setUniform(name, nComponents, value) {
            this.set_uniform_float(this._uniformLocations[name], nComponents, value);
        }

        updateUniforms(config, windowBounds) {
            applyUniforms.call(this, config, windowBounds);
        }
    }
    : class extends Clutter.ShaderEffect {
        vfunc_get_static_snippet() {
            const snippet = Cogl.Snippet.new(Cogl.SnippetHook.FRAGMENT, declarations, null);
            snippet.set_post(code);
            return snippet;
        }

        _setUniform(name, nComponents, value) {
            this.set_uniform_float(name, nComponents, value);
        }

        updateUniforms(config, windowBounds) {
            applyUniforms.call(this, config, windowBounds);
        }
    };

export const RoundedCornersEffect = GObject.registerClass({}, RoundedCornersEffectClass);
