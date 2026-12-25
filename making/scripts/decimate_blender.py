"""面を減らす（Blender の Decimate）。build.py が呼ぶ。
blender -b -P decimate_blender.py -- <in.npz> <out.npz>
in:  count, v<i> [N,3], f<i> [M,3], t<i> 目標の三角形の数
out: v<i>, f<i>
"""
import sys

import bpy
import numpy as np

src, dst = sys.argv[sys.argv.index('--') + 1:]
data = np.load(src)
out = {}
for i in range(int(data['count'])):
    v, f, target = data[f'v{i}'], data[f'f{i}'], int(data[f't{i}'])
    me = bpy.data.meshes.new('m')
    me.vertices.add(len(v))
    me.vertices.foreach_set('co', v.astype(np.float32).ravel())
    me.loops.add(len(f) * 3)
    me.loops.foreach_set('vertex_index', f.astype(np.int32).ravel())
    me.polygons.add(len(f))
    me.polygons.foreach_set('loop_start', np.arange(0, len(f) * 3, 3, dtype=np.int32))
    me.polygons.foreach_set('loop_total', np.full(len(f), 3, dtype=np.int32))
    me.update()
    me.validate()
    ob = bpy.data.objects.new('o', me)
    bpy.context.scene.collection.objects.link(ob)
    if target < len(f):
        m = ob.modifiers.new('d', 'DECIMATE')
        m.ratio = target / len(f)
        m.use_collapse_triangulate = True
    ev = ob.evaluated_get(bpy.context.evaluated_depsgraph_get())
    em = ev.to_mesh()
    em.calc_loop_triangles()
    vv = np.empty(len(em.vertices) * 3, np.float32)
    em.vertices.foreach_get('co', vv)
    tt = np.empty(len(em.loop_triangles) * 3, np.int32)
    em.loop_triangles.foreach_get('vertices', tt)
    out[f'v{i}'] = vv.reshape(-1, 3)
    out[f'f{i}'] = tt.reshape(-1, 3)
    ev.to_mesh_clear()
    bpy.data.objects.remove(ob)
    bpy.data.meshes.remove(me)
np.savez(dst, **out)
print('decimated', int(data['count']))
