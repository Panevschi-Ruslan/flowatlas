/** Whether the base side of a comparison is of an earlier version for a service, and has in its code the values that the head leaves out (R264). */
export type KeptValues = (service: string | undefined) => boolean;

/** No comparison of two graphs of this version asks anything but whether two texts are equal. */
export const NONE_KEPT: KeptValues = () => false;
