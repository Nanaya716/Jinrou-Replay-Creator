#target photoshop

(function () {
    var folder = File($.fileName).parent;
    var plan = File(folder + '/plan.txt');
    plan.open('r');
    var rows = plan.read().split(/\r?\n/);
    plan.close();
    var previous = app.documents.length ? app.activeDocument : null;
    var dialogs = app.displayDialogs;
    var doc;
    var started = new Date().getTime();
    var s = stringIDToTypeID;

    function changeText(layer, before, after) {
        if (before === after) return;
        var start = 0, tail = 0;
        while (start < before.length && start < after.length && before.charAt(start) === after.charAt(start)) start++;
        while (tail < before.length - start && tail < after.length - start &&
            before.charAt(before.length - tail - 1) === after.charAt(after.length - tail - 1)) tail++;
        function mapOffset(offset) {
            if (offset >= before.length - tail) return offset + after.length - before.length;
            if (offset <= start) return offset;
            return start + Math.round((offset - start) * (after.length - tail - start) / (before.length - tail - start));
        }
        var ref = new ActionReference();
        ref.putIdentifier(s('layer'), layer.id);
        var text = executeActionGet(ref).getObjectValue(s('textKey'));
        text.putString(s('textKey'), after);
        var names = ['textStyleRange', 'paragraphStyleRange', 'kerningRange'];
        for (var k = 0; k < names.length; k++) {
            var key = s(names[k]);
            if (!text.hasKey(key)) continue;
            var source = text.getList(key), ranges = new ActionList();
            for (var r = 0; r < source.count; r++) {
                var item = source.getObjectValue(r);
                var from = mapOffset(item.getInteger(s('from')));
                var to = mapOffset(item.getInteger(s('to')));
                if (from >= to) continue;
                item.putInteger(s('from'), from);
                item.putInteger(s('to'), to);
                ranges.putObject(source.getObjectType(r), item);
            }
            text.putList(key, ranges);
        }
        var command = new ActionDescriptor();
        command.putReference(s('null'), ref);
        command.putObject(s('to'), s('textLayer'), text);
        executeAction(s('set'), command, DialogModes.NO);
    }

    try {
        app.displayDialogs = DialogModes.NO;
        var names = File(folder + '/fonts.txt');
        names.open('r');
        var fonts = names.read().split('\n');
        names.close();
        for (var f = 0; f < fonts.length; f++) {
            if (!fonts[f]) continue;
            var fontName = decodeURIComponent(fonts[f]);
            try { app.fonts.getByName(fontName); }
            catch (error) {
                var missing = File(folder + '/missing-font.txt');
                missing.encoding = 'UTF-8';
                missing.open('w'); missing.write(fontName); missing.close();
                throw error;
            }
        }
        doc = app.open(File(folder + '/seed.psd'));
        for (var i = 0; i < rows.length; i++) {
            if (new Date().getTime() - started > 70000) throw Error('Roster rendering timeout');
            var fields = rows[i].split('\t');
            var layer = doc.artLayers.getByName('v' + i);
            changeText(layer, layer.textItem.contents, decodeURIComponent(fields[1]));
            if (fields[2] === '1') {
                var group = doc.layerSets.add();
                layer.move(group, ElementPlacement.INSIDE);
                group.artLayers.add();
                group.merge().name = 'v' + i;
            }
        }
        var options = new PhotoshopSaveOptions();
        options.layers = true;
        options.embedColorProfile = true;
        doc.saveAs(File(folder + '/result.psd'), options, true, Extension.LOWERCASE);
    } finally {
        try {
            if (doc) doc.close(SaveOptions.DONOTSAVECHANGES);
            if (previous) app.activeDocument = previous;
        } finally { app.displayDialogs = dialogs; }
    }
}());
