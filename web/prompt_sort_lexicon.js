// Shipped default lexicon for the "Anatomy" prompt sorter. Plain, JSON-serializable data:
// the Magik Text node lets you add/remove terms on top of it (see prompt_lexicon.js for the
// term syntax and the user layer). Kept deliberately lean: strong, high-precision terms only.
//
// Scoring (prompt_sort.js): a clause needs a summed score >= threshold (2) to be classified.
// strong 3 / medium 2 / weak 0.6; a rule counts once per clause (weak rules up to 3 distinct
// words), so one ambiguous word never classifies a clause alone. On equal scores the earlier
// entry wins the label, so order matters inside a section.

const raw = String.raw;
const E = (id, section, label, weight, scope, terms = [], patterns = [], extra = {}) => ({
  id, section, label, weight, scope, terms, patterns, ...extra,
});

export const DEFAULT_LEXICON = {
  version: 1,
  threshold: 2,
  entries: [
    // ================================================================ scene (timeline markers)
    E("scene.timecode", "scene", "Timecode", 5, "match", [], [
      raw`\[?\s*\d+(?:\.\d+)?\s*[\u2013\u2014-]\s*\d+(?:\.\d+)?\s*(?:seconds?|secs?|s)\b\s*\]?:?|\b\d{1,2}:\d{2}\s?[\u2013-]\s?\d{1,2}:\d{2}\b`,
    ]),
    E("scene.timing", "scene", "Timing", 5, "match", [
      "at # second~", "after # second~", "by # second~", "within # second~", "for # second~", "from # second~",
      "until # second~", "in the first # second~", "in the last # second~", "in the final # second~",
    ]),
    E("scene.beat", "scene", "Beat", 4, "match", [], [
      raw`(?<![\w-])(?:shot|scene|beat|part|stage|act)\s+\d+\b(?:\s*[\u2014\u2013:-](?!\w))?`,
    ]),

    // ================================================================ other (tokens, references, dialogue, audio)
    E("other.aspect", "other", "Aspect ratio", 5, "match",
      ["aspect ratio", "widescreen", "vertical video", "vertical format", "square format"], [
        raw`(?<![\w:.])(?:16:9|9:16|4:3|3:4|1:1|3:2|2:3|21:9|9:21|5:4|4:5|2\.39:1|1\.85:1|2:1|1:2|19\.5:9|3:1)(?![\w:])(?:\s+(?:aspect(?:\s+ratio)?|landscape|vertical|portrait|widescreen))?`,
        raw`(?<!\S)--(?:ar|aspect)\s+\S+`,
      ]),
    E("other.duration", "other", "Duration", 4, "match", ["# second~", "# sec~", "# minute~", "# min~"]),
    E("other.fps", "other", "Frame rate", 4, "match", ["#fps", "# fps", "# frames per second"]),
    E("other.resolution", "other", "Resolution", 4, "match", ["2k", "4k", "8k", "uhd", "full hd", "hd"], [
      raw`\d{3,4}p\b`, raw`\d{3,4}\s?[x\u00d7]\s?\d{3,4}`,
    ]),
    E("other.tag", "other", "Tag", 4, "match", [], [raw`<[^<>\n]{1,200}>`]),
    E("other.param", "other", "Parameter", 4, "match", [], [raw`(?<!\S)--[a-z][\w-]*(?:[ =]\d[\w.:/-]*)?`]),
    E("other.setting", "other", "Setting", 4, "match", [], [raw`\b(?:seed|steps|cfg|sampler|denoise)\s*[:=]\s*[\w.]+`]),
    E("other.quality", "other", "Quality", "strong", "match", [
      "masterpiece", "best quality", "high quality", "highly detailed", "ultra detailed", "extremely detailed",
      "intricate details", "sharp focus", "award-winning", "trending on artstation", "hdr", "ray tracing",
      "high resolution", "professional photography",
    ]),
    E("other.text_overlay", "other", "Text overlay", "strong", "piece", [
      "text overlay", "subtitle~", "caption~", "title card~", "lower third", "on-screen text", "text saying",
      "text reading", "text that says", "text that reads",
    ]),
    E("other.reference_tag", "other", "Reference", 5, "match", [], [raw`(?<!\w)@(?:image|video|audio)s?\s?\d+(?:\s?[\u2013-]\s?\d+)?:?`]),
    E("other.reference", "other", "Reference", 4, "piece",
      ["reference image~", "reference video~", "reference audio", "keyframe~", "first image", "second image", "third image", "last frame"], [
        raw`(?:(?:reference|input|source)\s+)?(?:images?|videos?|audio|clips?)\s+\d+(?:\s?(?:[\u2013-]|and|&|,)\s?\d+)?\b`,
      ]),
    E("other.reference_clause", "other", "Reference", 4, "piece", [], [
      raw`\b(?:use|match|follow|take|copy|mimic)\b[^.;,\n]{0,60}?\b(?:images?|videos?|audio|clips?)\s+\d+(?:\s?(?:[\u2013-]|and|&)\s?\d+)?\b`,
    ]),
    E("other.dialogue", "other", "Dialogue", 4, "match", [], [
      raw`\b(?:says?|said|whispers?|shouts?|asks?|answers?|replies|replied|sings?|sang|speaks?|mutters?|murmurs?|exclaims?|yells?|lines?|dialogue)\b[^\u201c"\n.;]{0,25}[\u201c"][^\u201d"\n]{1,300}[\u201d"]`,
    ]),
    E("other.quoted", "other", "Quoted text", 3, "match", [], [raw`[\u201c"][^\u201d"\n]{1,300}[\u201d"]`]),
    E("other.audio", "other", "Audio", "strong", "piece", [
      "ambient sound of", "sounds of", "sound of", "ambient sound", "sound", "ambient noise", "ambient music", "soundtrack",
      "sound effect~", "sfx", "audio", "music", "voiceover", "narrat*", "dialogue", "whisper~", "humming", "footsteps",
      "birdsong", "diegetic", "bgm", "sound design", "room tone", "reverb",
    ]),
    E("other.audio_weak", "other", "Audio", "weak", "piece", [
      "bass", "drone", "pulse~", "resonance", "hit~", "thud~", "clink~", "tap~", "drip~", "rustl*", "creak*", "hum",
      "buzz*", "hiss*", "rumbl*", "crackl*", "whoosh*", "boom~", "chime~", "bell~", "string~", "pizzicato", "synth~",
      "piano", "guitar", "violin", "cello", "drum~", "kick", "snare", "hi-hat", "brass", "sax", "saxophone", "horn~",
      "choir", "vocal~", "breath~", "friction", "echo", "tempo", "bpm", "rhythm", "melody", "chord~", "riff~", "brushwork",
    ]),

    // ================================================================ camera_style
    E("camera.move", "camera_style", "Camera move", "strong", "piece", [
      "push~ in", "push~ toward", "push~ forward", "push~ the camera", "pull~ back", "pull~ out", "zoom~ in", "zoom~ out",
      "dolly", "dolly in", "dolly out", "dolly zoom", "tracking shot", "pan~ left", "pan~ right", "pan~ across", "pan~ up",
      "pan~ down", "pan~ over", "pan~ to", "tilt~ up", "tilt~ down", "whip pan", "crane shot", "crane~ up", "crane~ down",
      "crane~ in", "crane~ out", "jib", "orbit shot", "orbit~ around", "handheld", "steadicam", "gimbal", "fpv",
      "fly-through", "time-lapse", "hyperlapse", "slow motion", "slow-mo", "static shot", "static camera", "locked-off",
      "follow shot", "following shot", "arc~ to", "arc~ around", "arc~ left", "arc~ right", "truck~ left", "truck~ right",
      "fixed camera", "focus pull~", "whip movement", "first-person", "third-person", "camera shake", "camera sway",
      "camera fixed", "camera static", "camera locked", "camera races", "camera swoops", "camera descends",
    ], [
      raw`camera (?:starts|begins|moves|pans|tilts|tracks|follows|pushes|pulls|zooms|dollies|orbits|circles|rises|sweeps|glides|cranes|rotates|spins|shakes|holds|stays|remains|slowly|gently|then|cuts|drifts|travels)`,
    ]),
    E("camera.transition", "camera_style", "Transition", "strong", "piece", [
      "hard cut~", "jump cut~", "match cut~", "smash cut~", "quick cut~", "sharp cut~", "cross cut~", "crossfade~",
      "dissolve~", "wipe~", "whip transition~", "flash to white", "seamless transition~", "fluid transition~",
      "soft transition~", "smooth transition~", "transition~", "speed ramp~", "split screen~", "shot/reverse shot", "cut at",
    ], [raw`cuts?\b(?= (?:to|back|away)\b)`, raw`^cuts?$`]),
    E("camera.shot", "camera_style", "Shot", "strong", "piece", [
      "extreme close-up~", "close-up~", "wide shot~", "wide-angle shot", "establishing shot~", "wide establishing shot",
      "medium close-up~", "medium shot", "medium long shot", "medium wide shot", "medium-close", "long shot", "close shot~",
      "full-body shot", "full-body portrait", "full shot", "cowboy shot", "over-the-shoulder shot", "over-the-shoulder",
      "two-shot", "point-of-view shot", "pov shot", "pov", "macro shot", "headshot", "aerial shot", "drone shot",
      "aerial drone shot", "overhead shot", "top-down shot", "bird's-eye view", "bird's-eye shot", "selfie", "tight framing",
      "symmetrical composition", "symmetrical framing", "rule of thirds", "centered composition", "ultra-wide", "extreme wide",
    ]),
    E("camera.angle", "camera_style", "Angle", "medium", "piece", [
      "low angle", "low angle shot", "high angle", "high angle shot", "dutch angle", "dutch angle shot", "overhead angle",
      "top-down angle", "eye-level angle", "worm's-eye", "bird's-eye angle", "canted angle", "from above", "from below",
      "back view", "rear view", "rear three-quarter view", "three-quarter view", "profile view", "side view", "front view", "eye level",
    ]),
    E("camera.film_stock", "camera_style", "Film stock", 4, "piece", [
      "#mm film", "# mm film", "super 8", "16mm", "kodak portra", "kodak vision", "kodak ektar", "kodak gold", "kodak tri-x",
      "portra", "ektachrome", "cinestill", "velvia", "provia", "film stock", "polaroid", "lomography", "ilford",
    ]),
    E("camera.body", "camera_style", "Camera", "strong", "piece", [
      "arri alexa", "arri", "alexa", "red komodo", "red dragon", "red v-raptor", "sony a7*", "sony fx*", "sony venice*",
      "canon eos*", "canon r*", "nikon", "leica", "hasselblad", "fujifilm gfx", "gopro", "imax", "dslr", "mirrorless",
      "camcorder", "disposable camera", "blackmagic", "panavision", "shot on", "shot with", "shot using",
    ]),
    E("camera.lens", "camera_style", "Lens", "strong", "piece", [
      "#mm", "# mm", "anamorphic", "fisheye lens~", "telephoto lens~", "wide-angle lens~", "tilt-shift lens~", "macro lens~",
      "prime lens~", "zoom lens~", "portrait lens~", "lens~", "f/#",
    ], [raw`f\d\.\d`]),
    E("camera.focus", "camera_style", "Focus", "strong", "piece", [
      "shallow depth of field", "deep depth of field", "shallow focus", "deep focus", "depth of field", "bokeh", "rack focus",
      "soft focus", "blurred background", "dof",
    ]),
    E("camera.film_look", "camera_style", "Film look", "strong", "piece", [
      "film grain", "grainy", "vignett*", "halation", "chromatic aberration", "lens flare~", "anamorphic flare~", "letterbox~",
      "cinemascope", "vhs", "vhs aesthetic", "retro film", "vintage film", "analog film", "analog look", "analog photo",
      "film noir", "motion blur", "light leak~", "crt", "scanline~", "glitch~", "signal interruption~", "halftone",
      "halftone dot~", "gate weave", "frame jitter", "film scan~", "misregistration", "exposure flicker", "exposure breathing",
      "exposure fluctuation", "optical smearing", "fine grain", "coarse grain", "heavy grain", "light grain", "analog grain",
      "analog stock", "cctv",
    ]),
    E("camera.color_grade", "camera_style", "Color grade", "strong", "piece", [
      "color grade~", "colour grade~", "color palette", "colour palette", "color scheme", "colour scheme", "teal and orange",
      "teal & orange", "sepia", "desaturated", "saturated", "high contrast", "low contrast", "technicolor", "monochrome",
      "monochromatic", "black and white", "duotone", "muted colors", "muted colours", "vibrant colors", "vibrant colours",
      "pastel colors", "pastel tones", "neon colors", "earth tones", "warm tones", "cool tones", "muted tones",
    ]),
    E("camera.style_ref", "camera_style", "Style reference", 4, "piece", [
      "in the style of", "in the manner of", "in the vein of", "style of", "inspired by", "reminiscent of", "à la", "a la",
    ]),
    E("camera.artist", "camera_style", "Artist", "strong", "match", [], [
      raw`by (?:[A-Z][\w'\u2019.-]+)(?: (?:van|von|de|da|di|del|la|le)? ?[A-Z][\w'\u2019.-]+){0,2}`,
    ], { caseSensitive: true }),
    E("camera.medium", "camera_style", "Medium", "strong", "match", [
      "video of", "photo of", "photograph of", "painting of", "illustration of", "render of", "drawing of", "portrait of",
      "image of", "picture of",
    ], [
      raw`(?:video|photo(?:graph)?|painting|illustration|render|animation|drawing|sketch|portrait|film|movie|clip|footage|image|picture|artwork|still|screenshot|poster)\s+(?:showing|depicting|featuring|capturing)`,
    ]),
    E("camera.style", "camera_style", "Style", "strong", "match", [
      "cinematic", "photorealistic", "photoreal", "hyperrealistic", "anime", "manga", "cartoon", "cartoonish", "comic book",
      "pixel art", "low poly", "vector art", "line art", "digital art", "digital painting", "concept art", "oil painting",
      "watercolor", "watercolour", "ink drawing", "pencil sketch", "3d render", "cgi", "claymation", "stop motion",
      "cel shaded", "impressionist", "surreal", "surrealist", "cyberpunk", "steampunk", "vaporwave", "noir", "documentary",
      "found footage", "painterly", "matte painting", "live action", "hand-drawn", "motion graphics", "2d animation",
      "3d animation", "collage",
    ]),
    E("camera.format", "camera_style", "Format", "medium", "match", [
      "footage", "teaser", "trailer", "commercial", "music video", "fashion film", "fashion short", "fashion campaign",
      "brand film", "title sequence", "opening title sequence", "motion poster", "promo", "montage", "short drama", "short film",
    ]),

    // ================================================================ atmosphere_location
    E("atmos.time", "atmosphere_location", "Time of day", "strong", "piece", [
      "golden hour", "blue hour", "magic hour", "sunrise", "sunset", "sundown", "dawn", "dusk", "twilight", "midnight", "noon",
      "midday", "daybreak", "nightfall", "nighttime", "night time", "at night", "night sky", "starry night", "moonlit night",
      "early morning", "late morning", "early afternoon", "late afternoon", "early evening", "late evening", "late night",
    ]),
    E("atmos.daypart", "atmosphere_location", "Time of day", "medium", "piece", [], [
      raw`(?<!\w)(?:morning|afternoon|evening)(?!\w)(?! (?:gown|dress|wear|attire|coffee))`,
    ]),
    E("atmos.season", "atmosphere_location", "Season", "strong", "piece", ["autumnal", "wintry", "springtime", "summertime"], [
      raw`(?<!\w)(?:in|during|late|early|mid)[- ](?:spring|summer|autumn|winter)(?!\w)`,
    ]),
    E("atmos.location", "atmosphere_location", "Location", "medium", "piece", [
      "forest", "woods", "woodland", "jungle", "mountain~", "valley", "cliff~", "fjord", "lake~", "river~", "ocean", "sea",
      "beach", "shore", "shoreline", "coast", "island", "desert", "dune~", "canyon", "cave~", "waterfall", "meadow", "farm",
      "village", "town", "city", "cityscape", "street~", "alley", "rooftop~", "skyline", "harbor", "harbour", "dock~", "pier",
      "castle", "palace", "temple", "church", "cathedral", "ruins", "library", "kitchen", "bedroom", "bathroom", "living room",
      "office", "classroom", "cafe", "café", "restaurant", "market", "garden", "playground", "stadium", "arena", "studio",
      "warehouse", "factory", "laboratory", "hospital", "subway", "airport", "spaceship", "space station", "planet",
      "battlefield", "swamp", "marsh", "tundra", "glacier", "volcano", "savanna", "prairie", "countryside", "suburb~",
      "apartment", "mansion", "cottage", "cabin", "bunker", "dungeon", "throne room", "ballroom", "corridor", "hallway",
      "staircase", "basement", "attic", "balcony", "courtyard", "plaza", "boulevard", "highway", "tunnel", "underwater",
      "outer space", "wasteland", "bridge", "lighthouse", "vineyard", "pond", "bay", "reef", "oasis", "hilltop",
    ]),
    E("atmos.weather", "atmosphere_location", "Weather", "medium", "piece", [
      "rainy", "raining", "rainfall", "raindrop~", "drizzle", "storm~", "stormy", "thunder", "thunderstorm", "snow", "snowy",
      "snowing", "snowfall", "snowstorm", "blizzard", "fog", "foggy", "mist", "misty", "haze", "hazy", "overcast", "cloud~",
      "cloudy", "clear sky", "sunny", "windy", "breeze", "sandstorm", "lightning", "frost", "frosty", "humid", "downpour",
    ], [raw`(?<!\w)rain(?!\w)(?![- ](?:jacket|coat|boots?|gear|hat|cape|poncho|wear))`]),
    E("atmos.lighting", "atmosphere_location", "Lighting", "strong", "piece", [
      "lighting", "backlit", "backlight", "backlighting", "rim light", "rim lighting", "key light", "fill light", "softbox",
      "spotlight~", "sunlight", "moonlight", "candlelight", "candle light", "firelight", "lamplight", "lamp light",
      "neon light~", "neon glow", "neon sign~", "volumetric light~", "volumetric fog", "volumetric lighting", "volumetric rays",
      "volumetric mist", "volumetric haze", "god rays", "light rays", "sun rays", "chiaroscuro", "low-key", "high-key",
      "hard light", "soft light", "natural light", "ambient light", "golden light", "glare", "sun-kissed", "lit by",
      "lit from", "illuminated by", "the only light", "only light source", "light source", "light coming from", "light from",
      "warm light", "cold light", "harsh light", "dim light", "bright light", "cool light", "diffused light", "dappled light",
      "flickering light",
    ]),
    E("atmos.lighting_weak", "atmosphere_location", "Lighting", "weak", "piece", [
      "light", "glow~", "shadow~", "silhouette~", "lantern", "lamp", "torch", "reflect*", "shimmer*", "sparkl*", "luminous",
      "radiant", "bioluminescen*",
    ]),
    E("atmos.mood", "atmosphere_location", "Mood", "strong", "piece", ["mood", "atmosphere", "atmospheric", "vibe~", "ambiance", "ambience"]),
    E("atmos.mood_weak", "atmosphere_location", "Mood", "weak", "piece", [
      "calm", "melancholic", "melancholy", "serene", "peaceful", "tranquil", "eerie", "ominous", "moody", "haunting", "dreamy",
      "nostalgic", "whimsical", "tense", "gloomy", "cozy", "cosy", "somber", "sombre", "mysterious", "romantic", "magical",
      "foreboding", "ethereal", "uneasy", "bleak", "lonely", "hopeful", "dystopian", "brooding", "enchanting",
    ]),
    E("atmos.setting_cue", "atmosphere_location", "Setting", 1, "piece", [
      "set in", "set on", "set at", "located in", "located at", "in the background", "in the distance", "on the horizon",
      "backdrop", "surroundings", "surrounded by", "landscape", "scenery", "environment",
    ]),

    // ================================================================ scene (actions, sequence)
    E("scene.action", "scene", "Action", "medium", "piece", [
      "walk~", "run~", "climb~", "open~", "turn~", "look~", "reach~", "lift~", "grab~", "throw~", "catch~", "jump~", "leap~",
      "dance~", "fight~", "kiss~", "hug~", "laugh~", "cry~", "eat~", "drink~", "step~", "stride~", "enter~", "exit~", "leave~",
      "arrive~", "approach~", "follow~", "chase~", "escape~", "hide~", "fall~", "rise~", "float~", "fly~", "swim~", "dive~",
      "race~", "rush~", "stumble~", "slip~", "nod~", "point~", "pull~", "push~", "replace~", "pour~", "break~", "shout~",
      "pick~", "stand", "stands", "stood", "sit", "sits", "sat", "kneel", "kneels", "knelt", "lean", "leans", "carries", "carried",
    ], [], { splitBefore: true }),
    E("scene.onset", "scene", "Sequence", "strong", "piece", ["begin~ to", "start~ to"]),
    E("scene.sequence", "scene", "Sequence", "medium", "piece", [
      "then", "suddenly", "finally", "meanwhile", "eventually", "moments later", "as soon as",
      "after that", "at the end", "in the end", "in the beginning", "at first",
    ]),

    // ================================================================ persona
    E("persona.subject", "persona", "Subject", "medium", "piece", [
      "person", "people", "man", "men", "woman", "women", "boy", "girl", "child", "children", "kid~", "baby", "toddler",
      "teen", "teenager", "lady", "gentleman", "guy~", "figure", "couple", "crowd", "protagonist", "character~", "hero",
      "heroine", "model", "dancer", "musician", "soldier", "knight", "warrior", "king", "queen", "wizard", "witch", "robot",
      "android", "alien", "creature", "monster", "dragon", "dog", "cat", "horse", "bird", "fox", "wolf", "bear", "rabbit",
      "friend~", "lead",
    ], [raw`[a-z]{3,}(?:man|woman)(?!\w)`]),
    E("persona.age", "persona", "Age", "medium", "piece", [
      "elderly", "young", "middle-aged", "teenage", "aged", "# year~ old",
    ], [raw`(?<!\w)in (?:his|her|their) (?:early |late |mid )?(?:teens|twenties|thirties|forties|fifties|sixties|seventies|eighties|nineties)(?!\w)`]),
    E("persona.appearance", "persona", "Appearance", "medium", "piece", [
      "hair", "eye~", "face~", "beard~", "mustache", "skin", "freckle~", "wrinkle~", "scar~", "tattoo~", "lips", "nose",
      "teeth", "complexion", "ponytail", "braid~", "bangs", "bald",
    ]),
    E("persona.clothing", "persona", "Clothing", "medium", "piece", [
      "coat~", "jacket~", "raincoat", "trench coat", "dress", "shirt~", "suit~", "hat~", "cap", "scarf", "gloves", "boots",
      "shoes", "sneakers", "jeans", "skirt", "uniform~", "robe~", "cloak~", "armor", "armour", "helmet~", "mask~", "glasses",
      "sunglasses", "necklace", "crown", "hoodie", "sweater", "apron", "outfit", "clothes", "clothing",
    ]),
    E("persona.wearing", "persona", "Clothing", "medium", "piece", ["wearing", "wears", "dressed in"], [], { splitBefore: true }),
    E("persona.expression", "persona", "Expression", "medium", "piece", [
      "expression", "smile~", "smirk~", "frown~", "grin~", "scowl~", "gaze~", "stare~", "glare~", "tears",
    ]),
    E("persona.pose", "persona", "Pose", "medium", "piece", [
      "standing", "sitting", "kneeling", "leaning", "lying", "crouching", "resting", "sleeping", "seated", "posed", "holding",
      "carrying", "arms crossed", "hands in pockets",
    ], [], { splitBefore: true }),
    E("persona.pronoun", "persona", "Subject", "weak", "piece", ["he", "she", "they", "him", "her", "his", "their"]),
  ],

  lists: {
    joiners: [
      "with", "while", "as", "at", "in", "on", "under", "against", "during", "after", "before", "near", "set", "using", "and",
      "but", "then", "where", "to", "of", "cuts", "cut", "across", "through", "beside", "behind", "inside", "outside", "along",
      "beneath", "among", "amid", "around", "atop", "into", "onto", "toward", "towards", "within",
    ],
    // Prepositions that start a tail glued onto the previous participle/persona/scene item.
    tail_preps: [
      "in", "on", "at", "under", "against", "near", "over", "across", "through", "beside", "behind", "inside", "outside",
      "along", "beneath", "among", "amid", "around", "atop", "into", "onto", "toward", "towards", "within", "of", "to", "with",
    ],
    // A segment starting with one of these is an exclusion ("no text", "avoid blur", "negative prompt: ...").
    avoid_starts: [
      "no", "not", "without", "avoid", "avoiding", "never", "don't", "do not", "exclude", "excluding", "--no",
      "negative prompt:", "negative:", "constraint:", "constraints:",
    ],
    determiners: ["a", "an", "the", "his", "her", "their", "its", "my", "our", "your", "this", "that", "these", "those"],
    stopwords: [
      "a", "an", "the", "of", "and", "or", "with", "in", "on", "at", "to", "his", "her", "their", "its", "by", "for", "from",
      "as", "while", "he", "she", "they", "it", "we", "you", "i",
    ],
    tail_stops: [
      "a", "an", "the", "his", "her", "their", "its", "he", "she", "they", "it", "we", "there", "this", "that", "these", "those",
      "my", "our", "your", "some",
    ],
    video_cues: [
      "video", "clip~", "footage", "animation", "animated", "camera starts", "camera begins", "camera moves", "camera pans",
      "pan~", "dolly", "tracking shot", "slow motion", "time-lapse", "fps", "second~", "then", "begin~ to", "start~ to",
      "zoom~ in", "zoom~ out", "push~ in", "motion", "loop~", "transition~",
    ],
    image_cues: [
      "photo", "photograph", "portrait", "illustration", "painting", "drawing", "render", "poster", "wallpaper", "artwork",
      "sketch", "image", "picture",
    ],
  },

  // "Camera: first-person, eye level" / "Audio: ...": a header states the section. Unclassified text that
  // follows (until the next sentence or line) takes it when `inherit` is true.
  headers: [
    { terms: ["camera movement"], section: "camera_style", label: "Camera move", inherit: true },
    { terms: ["camera"], section: "camera_style", label: "Camera", inherit: true },
    { terms: ["lighting"], section: "atmosphere_location", label: "Lighting", inherit: true },
    { terms: ["audio", "sound design", "sound", "bgm", "music", "sfx", "soundtrack"], section: "other", label: "Audio", inherit: true },
    { terms: ["visual style", "style"], section: "camera_style", label: "Style", inherit: false },
    { terms: ["subject", "character", "characters", "cast"], section: "persona", label: "Subject", inherit: true },
    { terms: ["story", "scene", "action", "plot"], section: "scene", label: "Action", inherit: true },
  ],
};
