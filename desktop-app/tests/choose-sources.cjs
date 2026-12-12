'use strict';
// Exercise the same settings control that people use, including the first-run dialog.
module.exports = async function chooseSources(wc, ids) {
    await wc.executeJavaScript(`(() => {
        const panel=document.getElementById('sourceLibrary');
        if(!panel.open)document.getElementById('manageSources').click();
        const wanted=${JSON.stringify(ids)};
        const boxes=[...panel.querySelectorAll('input[type=checkbox]')];
        for(const box of boxes) {
            if(box.checked!==(wanted===null || wanted.includes(box.value)))box.click();
        }
        document.getElementById('sourceLibrarySave').click();
    })()`);
};
