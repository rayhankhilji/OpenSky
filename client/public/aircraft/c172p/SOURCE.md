# Source of the c172p model

- Upstream: https://github.com/c172p-team/c172p
- Commit: `66ae50bd092ab2487caea3f53fbee7640920cdb9`
- License: GPL-2.0 (see LICENSE in this directory)

The editable sources are the upstream AC3D models (`Models/**/*.ac`), their textures and the model
XML files (`Models/c172p.xml` and the files it includes), together with our converter
`scripts/ac2gltf/` in this repository. Regenerate with:

```
node scripts/ac2gltf/convert.mjs --src <path to c172p checkout>
```

The generated files (`c172p.glb`, `c172p.anim.json`, `properties.txt`, `liveries/`) should not be
edited by hand.
