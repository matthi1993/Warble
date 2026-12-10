/** Where a face is in its photo, relative to the EXIF-oriented image. */
export interface FaceRef {
  path: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** One detected face in a photo and its current person assignment. */
export interface PhotoFace extends FaceRef {
  id: number;
  personId: number | null;
  personName: string | null;
}

/** A group of similar faces; `name` is null until the user names them. */
export interface Person {
  id: number;
  name: string | null;
  photoCount: number;
  faceCount: number;
  /** The clearest visible face, used as the person's picture. */
  avatar: FaceRef | null;
}
