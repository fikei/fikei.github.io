// Generated from crates/schema/feed-v1.json by crates/tools/sync-shared.mjs.
// Do not edit; edit the schema and run the tool.
export const feedSchema = {
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://ctrl.rodeo/crates/schema/feed-v1.json",
  "title": "crates-feed/v1",
  "description": "The feed a person's agent pushes to POST /functions/v1/ingest-tracks. Additive changes are minor and keep this file; a breaking change is a new file (feed-v2.json) with a note in DECISIONS.md. Unknown properties on a track are kept, never rejected.",
  "type": "object",
  "required": [
    "schema",
    "mode",
    "tracks"
  ],
  "properties": {
    "schema": {
      "const": "crates-feed/v1"
    },
    "generated_at": {
      "type": [
        "string",
        "null"
      ],
      "description": "RFC 3339 time the feed was built."
    },
    "mode": {
      "enum": [
        "replace-all",
        "upsert"
      ],
      "description": "replace-all: tracks absent from this feed leave the feed (their evaluation, cues and signals are kept). upsert: only the tracks sent change."
    },
    "tracks": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/track"
      }
    }
  },
  "$defs": {
    "track": {
      "type": "object",
      "required": [
        "id",
        "artist",
        "title",
        "provenance"
      ],
      "properties": {
        "id": {
          "type": "string",
          "minLength": 1,
          "maxLength": 512,
          "description": "Stable forever. One id is one exact version of one track."
        },
        "artist": {
          "type": "string",
          "minLength": 1
        },
        "title": {
          "type": "string",
          "minLength": 1,
          "description": "The exact version's title, remix or edit name included."
        },
        "version": {
          "type": [
            "string",
            "null"
          ],
          "description": "The version name alone when the agent knows it, for example \"Whethan Remix\"."
        },
        "genre": {
          "type": [
            "string",
            "null"
          ]
        },
        "crate": {
          "type": [
            "string",
            "null"
          ],
          "description": "The genre box. Null means the genre is the crate."
        },
        "bpm": {
          "type": [
            "number",
            "null"
          ],
          "exclusiveMinimum": 0
        },
        "key_camelot": {
          "type": [
            "string",
            "null"
          ],
          "pattern": "^(1[0-2]|[1-9])[AB]$"
        },
        "release_date": {
          "type": [
            "string",
            "null"
          ],
          "pattern": "^\\d{4}(-\\d{2}(-\\d{2})?)?$"
        },
        "added_at": {
          "type": [
            "string",
            "null"
          ],
          "pattern": "^\\d{4}-\\d{2}-\\d{2}"
        },
        "quarantined": {
          "type": "boolean",
          "description": "Held out of the Inbox and Crates until the agent clears it."
        },
        "provenance": {
          "$ref": "#/$defs/provenance"
        },
        "sources": {
          "type": "array",
          "items": {
            "$ref": "#/$defs/source"
          }
        },
        "best_playable": {
          "anyOf": [
            {
              "type": "null"
            },
            {
              "$ref": "#/$defs/source"
            }
          ]
        },
        "best_download": {
          "anyOf": [
            {
              "type": "null"
            },
            {
              "$ref": "#/$defs/download"
            }
          ]
        },
        "ownership": {
          "$ref": "#/$defs/ownership"
        }
      }
    },
    "provenance": {
      "type": "object",
      "required": [
        "discovered"
      ],
      "description": "Where the track was discovered. Every track has at least one entry.",
      "properties": {
        "discovered": {
          "type": "array",
          "minItems": 1,
          "items": {
            "$ref": "#/$defs/discovery"
          }
        },
        "context": {
          "type": [
            "string",
            "null"
          ],
          "description": "Why this track was taken from that place."
        }
      }
    },
    "discovery": {
      "type": "object",
      "required": [
        "kind"
      ],
      "properties": {
        "kind": {
          "enum": [
            "instagram_reel",
            "instagram_post",
            "youtube_video",
            "spotify_playlist",
            "soundcloud",
            "bandcamp",
            "shazam",
            "sender",
            "other"
          ]
        },
        "url": {
          "type": [
            "string",
            "null"
          ]
        },
        "profile": {
          "type": [
            "string",
            "null"
          ],
          "description": "The account that posted it, for example \"@name\"."
        },
        "channel": {
          "type": [
            "string",
            "null"
          ]
        },
        "sender": {
          "type": [
            "string",
            "null"
          ]
        },
        "playlist": {
          "type": [
            "string",
            "null"
          ]
        },
        "position": {
          "type": [
            "integer",
            "null"
          ]
        },
        "note": {
          "type": [
            "string",
            "null"
          ]
        }
      }
    },
    "source": {
      "type": "object",
      "required": [
        "platform"
      ],
      "properties": {
        "platform": {
          "type": "string",
          "minLength": 1
        },
        "url": {
          "type": [
            "string",
            "null"
          ]
        },
        "id": {
          "type": [
            "string",
            "null"
          ]
        },
        "playable": {
          "enum": [
            "full",
            "preview",
            null
          ]
        },
        "buy": {
          "type": "boolean"
        },
        "download": {
          "type": "boolean"
        },
        "free": {
          "type": "boolean"
        },
        "quality": {
          "type": [
            "string",
            "null"
          ]
        },
        "stream_url": {
          "type": [
            "string",
            "null"
          ],
          "description": "Lawful direct audio only. Never a ripped stream."
        },
        "embed_url": {
          "type": [
            "string",
            "null"
          ]
        },
        "duration": {
          "type": [
            "number",
            "null"
          ]
        },
        "note": {
          "type": [
            "string",
            "null"
          ]
        }
      }
    },
    "download": {
      "type": "object",
      "required": [
        "url",
        "kind"
      ],
      "properties": {
        "url": {
          "type": "string",
          "minLength": 1
        },
        "kind": {
          "enum": [
            "free",
            "buy"
          ]
        },
        "platform": {
          "type": [
            "string",
            "null"
          ]
        },
        "quality": {
          "type": [
            "string",
            "null"
          ]
        },
        "label": {
          "type": [
            "string",
            "null"
          ]
        },
        "price": {
          "type": [
            "string",
            "null"
          ]
        }
      }
    },
    "ownership": {
      "type": "object",
      "required": [
        "status"
      ],
      "properties": {
        "status": {
          "enum": [
            "owned",
            "free",
            "purchasable",
            "missing"
          ]
        },
        "file": {
          "type": [
            "string",
            "null"
          ],
          "description": "File name or path in the owner's library. The audio itself is never sent."
        },
        "quality": {
          "type": [
            "string",
            "null"
          ]
        },
        "store": {
          "type": [
            "string",
            "null"
          ]
        }
      }
    }
  }
};
