# Notes and Frames

*The two canvas objects that organise a graph without running: a Note for context and a Frame for grouping related nodes.*

## Prerequisites

- [The Canvas](../canvas.md) for the node menu, selection and grouping shortcuts.

## Notes and Frames Are Not Steps

A **Note** and a **Frame** are canvas objects. They have no handles, no run result and no entry in a run, and the runner removes them before it walks the graph. They are saved in the workflow like nodes, so they travel with the workflow's JSON, exports and git.

## Note

A Note documents a branch or a decision without running. Drag **Note** from the **Annotations** section of the Add nodes panel, or choose **Note** from the canvas quick-add menu.

- The title field reads **Note** until you type a name.
- The body field's placeholder reads **Write the context this branch needs...**.
- Both fields are edited directly on the canvas: click the title or the body and type. There is no editor dialog.
- A note has no input or output handle, so it cannot be connected and never runs.

A note is a metadata plate on the canvas: a flat surface with a dashed border, quiet until the pointer or focus arrives. It can be selected, moved, copied and deleted like any other canvas item.

## Frame

A Frame draws a boundary behind its member nodes so a large graph stays readable, and moves the group as one unit.

Create one by selecting two or more ungrouped nodes and pressing `Ctrl+G`, or by clicking **Frame selection** on the toolbar. The frame is a persisted Group node, not an overlay.

- **Move the frame** by dragging its name pill. Clicks inside the frame reach the canvas, so a box-selection or a click on a member node works normally.
- **Resize** a selected frame from its resize handles. The minimum size keeps the name bar usable.
- **Rename** by double-clicking the name pill, typing, and pressing `Enter`. `Escape` cancels the rename.
- **Tint** a selected frame with the colour swatches that appear in its bar. The name's colour and the frame's boundary follow the tint.
- **Release** a frame with `Ctrl+Shift+G`, **Ungroup selection** on the toolbar, or the **Ungroup** button in the frame's bar.
- **Add a member** by dragging a node so it lands inside the frame; it is adopted on drop. Drag a member out to leave the frame.

A frame has no handles and never runs. Its members keep their own edges and their own results.

In the **Map** layout, APIWeave groups steps into frames called chapters and shows each as a card you can open. Rename a chapter, or change its colour, and it becomes your own frame. See [Map](../canvas.md#map).

## Troubleshooting

- **If a note does not appear in the run**, it is not a step. Notes and frames are removed before execution; nothing about them is sent.
- **If you cannot connect a note or frame**, that is expected: neither has handles.
- **If a frame moves when you click inside it**, grab its name pill instead. Clicks inside the frame are passed to the canvas on purpose.
- **If Frame selection is disabled**, select two or more nodes that are not already in a frame. A frame or a framed node uses **Ungroup selection** instead.
- **If a frame disappears when you ungroup it**, that is the ungroup action: the frame object is removed and its members stay on the canvas.

## Related

- [The Canvas](../canvas.md)
- [Node Reference](README.md)
- [Node Presets](../node-presets.md)
- [Projects](../projects.md)
