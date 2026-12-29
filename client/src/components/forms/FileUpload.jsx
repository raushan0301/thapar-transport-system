/* eslint-disable */
import { useState } from 'react';
import { Upload, X, FileText, Image, AlertCircle, CheckCircle, Loader } from 'lucide-react';
import { uploadFileTemp } from '../../services/cloudinaryService';
import toast from 'react-hot-toast';
import { MAX_FILE_SIZE, ALLOWED_FILE_TYPES } from '../../utils/constants';
import compressImage from '../../utils/compressImage';
import { isValidFileSize, isValidFileType } from '../../utils/helpers';

/**
 * Uploads a file as soon as it is chosen. It belongs to no request yet: the page keeps it in
 * `uploadedFiles` and attaches it when the request is saved (attachFiles).
 * 
 * Props:
 *   onUploadStart()            — called when an upload begins
 *   onUploadComplete(fileData) — called when it is done, with null if it failed
 *   onRemove(index)            — called when one of `uploadedFiles` is removed
 *   uploadedFiles              — array of already-uploaded file data objects (from parent state)
 *   existingFiles              — files already saved with the request; shown, but not removable here
 *   disabled                   — disables the upload area when true
 */
const FileUpload = ({ onUploadStart, onUploadComplete, onRemove, uploadedFiles = [], existingFiles = [], disabled = false }) => {
  const [uploading, setUploading] = useState(false);

  const handleFileSelect = async (e) => {
    const picked = e.target.files[0];
    // Clear the input so picking the same file again (e.g. to retry) fires onChange
    e.target.value = '';
    if (!picked) return;

    // Big phone photos are made smaller here; only other files can be too large
    setUploading(true);
    const selectedFile = await compressImage(picked);
    setUploading(false);

    if (!isValidFileType(selectedFile.type, ALLOWED_FILE_TYPES)) {
      toast.error('Invalid file type. Only PDF, JPG, PNG are allowed.');
      return;
    }

    if (!isValidFileSize(selectedFile.size, MAX_FILE_SIZE)) {
      toast.error(selectedFile.type.startsWith('image/') ? 'This photo could not be made smaller. Please try another one.' : 'PDF files must be less than 5MB');
      return;
    }

    setUploading(true);
    if (onUploadStart) onUploadStart();
    const uploadToast = toast.loading('Uploading...');

    try {
      const { data, error } = await uploadFileTemp(selectedFile);

      if (error || !data) {
        toast.dismiss(uploadToast);
        toast.error(`Upload failed: ${error || 'Unknown error'}`);
        if (onUploadComplete) onUploadComplete(null);
        return;
      }

      toast.dismiss(uploadToast);
      toast.success('File uploaded!');
      if (onUploadComplete) onUploadComplete(data);
    } catch (err) {
      toast.dismiss(uploadToast);
      toast.error('Upload failed. Please try again.');
      if (onUploadComplete) onUploadComplete(null);
      console.error('Upload error:', err);
    } finally {
      setUploading(false);
    }
  };

  const getFileIcon = (fileType = '') => {
    if (['jpg', 'jpeg', 'png', 'gif', 'webp'].includes(fileType.toLowerCase())) {
      return <Image className="w-5 h-5 text-blue-600" />;
    }
    return <FileText className="w-5 h-5 text-red-600" />;
  };

  const allFiles = [...(existingFiles || []), ...(uploadedFiles || [])];

  return (
    <div className="mb-4">
      {/* Upload Drop Zone */}
      <div className="mb-4">
        <input
          type="file"
          id="file-upload"
          className="hidden"
          accept="image/*,application/pdf"
          onChange={handleFileSelect}
          disabled={uploading || disabled}
        />
        <label htmlFor={uploading || disabled ? undefined : 'file-upload'}>
          <div className={`
            border-2 border-dashed rounded-xl p-6 text-center transition-all
            ${uploading || disabled
              ? 'bg-gray-50 border-gray-200 cursor-not-allowed opacity-60'
              : 'bg-blue-50/30 border-blue-200 hover:border-blue-400 hover:bg-blue-50 cursor-pointer'}
          `}>
            <div className="flex flex-col items-center">
              <div className={`p-3 rounded-full mb-3 ${uploading ? 'bg-gray-100' : 'bg-blue-100'}`}>
                {uploading
                  ? <Loader className="w-6 h-6 text-blue-600 animate-spin" />
                  : <Upload className="w-6 h-6 text-blue-600" />}
              </div>
              <p className="text-sm font-bold text-gray-900">
                {uploading ? 'Uploading...' : 'Click to upload or drag and drop'}
              </p>
              <p className="text-xs text-gray-500 mt-1 uppercase tracking-wider font-semibold">
                Photo (any size) or PDF (max 5MB)
              </p>
            </div>
          </div>
        </label>
      </div>

      {/* File List */}
      {allFiles.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {allFiles.map((file, index) => {
            const isExisting = !!file.id; // server-saved file has an `id`
            const fileName = file.file_name || file.name || 'File';
            const fileType = file.file_type || file.type || '';
            const fileSize = file.file_size || file.size || 0;
            const fileUrl = file.file_url || file.thumbnail_url || null;

            return (
              <div
                key={isExisting ? file.id : `up-${index}`}
                className={`flex items-center justify-between p-3 rounded-xl border shadow-sm ${
                  isExisting
                    ? 'bg-white border-gray-200'
                    : 'bg-green-50 border-green-200'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  {/* Thumbnail or icon */}
                  {fileUrl && ['jpg', 'jpeg', 'png', 'gif', 'webp'].includes(fileType.toLowerCase()) ? (
                    <img
                      src={fileUrl}
                      alt={fileName}
                      className="w-10 h-10 object-cover rounded-lg flex-shrink-0 border border-gray-200"
                    />
                  ) : (
                    <div className="flex-shrink-0">{getFileIcon(fileType)}</div>
                  )}
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-gray-900 truncate">{fileName}</p>
                    <div className="flex items-center gap-1 mt-0.5">
                      {!isExisting && (
                        <CheckCircle className="w-3 h-3 text-green-500 flex-shrink-0" />
                      )}
                      <p className={`text-[10px] font-bold uppercase ${isExisting ? 'text-gray-400' : 'text-green-600'}`}>
                        {(fileSize / 1024).toFixed(1)} KB • {isExisting ? 'SAVED' : 'UPLOADED ✓'}
                      </p>
                    </div>
                  </div>
                </div>
                {!isExisting && (
                  <button
                    type="button"
                    onClick={() => onRemove && onRemove(index - (existingFiles || []).length)}
                    disabled={disabled}
                    className="p-1.5 hover:bg-red-50 text-gray-400 hover:text-red-600 rounded-lg transition-colors flex-shrink-0 disabled:opacity-40"
                    title="Remove"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default FileUpload;