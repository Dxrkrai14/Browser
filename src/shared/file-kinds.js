'use strict';
// Which group a downloaded file belongs to, judged by its name, or by what the server called it when the name has no ending.
const KINDS = {
  documents: ['Documents', 'pdf doc docx docm odt rtf txt md xls xlsx xlsm ods csv tsv ppt pptx pptm odp epub mobi azw3 pages numbers key tex xps html htm mhtml json xml log ics vcf'],
  pictures: ['Pictures', 'jpg jpeg jfif png gif webp avif bmp tif tiff svg heic heif ico psd raw cr2 cr3 nef arw dng xcf ai eps'],
  music: ['Music', 'mp3 m4a aac flac wav ogg oga opus wma aiff mid midi m4b'],
  videos: ['Videos', 'mp4 m4v mkv webm mov avi wmv flv mpg mpeg 3gp ogv srt vtt'],
  archives: ['Compressed', 'zip rar 7z tar gz tgz bz2 xz zst cab lz lzma'],
  programs: ['Programs', 'exe msi msix msixbundle appx appinstaller bat cmd ps1 jar apk dmg pkg deb rpm appimage iso img vhd vhdx crx xpi'],
  other: ['Other', ''],
};
const BY_ENDING = new Map(Object.entries(KINDS).flatMap(([k, [, list]]) => list.split(' ').filter(Boolean).map((e) => [e, k]))); const BY_TYPE = { image: 'pictures', audio: 'music', video: 'videos', text: 'documents' };
function kindOf(name, type = '') { const m = /[^.]\.([a-z0-9]{1,12})$/i.exec(name); return (m && BY_ENDING.get(m[1].toLowerCase())) || (m ? 'other' : BY_TYPE[type.split('/')[0]] || (/pdf/.test(type) ? 'documents' : 'other')); }
module.exports = { KINDS, kindOf };
