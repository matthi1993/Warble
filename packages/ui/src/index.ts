/**
 * UI side-effect entry. Registers globally-used Lit components and
 * loads the design-token CSS. Imported once by each app entry point.
 *
 * Components only used inside a single view (e.g. cards) register
 * themselves via direct side-effect imports at their consumer.
 */
import "@awesome.me/webawesome/dist/styles/themes/default.css";
import "@awesome.me/webawesome/dist/components/button/button.js";
import "@awesome.me/webawesome/dist/components/card/card.js";
import "@awesome.me/webawesome/dist/components/checkbox/checkbox.js";
import "@awesome.me/webawesome/dist/components/input/input.js";
import "@awesome.me/webawesome/dist/components/option/option.js";
import "@awesome.me/webawesome/dist/components/badge/badge.js";
import "@awesome.me/webawesome/dist/components/radio-group/radio-group.js";
import "@awesome.me/webawesome/dist/components/radio/radio.js";
import "@awesome.me/webawesome/dist/components/rating/rating.js";
import "@awesome.me/webawesome/dist/components/select/select.js";
import "@awesome.me/webawesome/dist/components/switch/switch.js";
import "@awesome.me/webawesome/dist/components/tab-group/tab-group.js";
import "@awesome.me/webawesome/dist/components/textarea/textarea.js";
import "./styles/global.css";
import "./icons/pf-icon";
import "./controls/pf-button";
import "./controls/pf-icon-button";
import "./controls/pf-slider";
import "./controls/pf-theme-toggle";
